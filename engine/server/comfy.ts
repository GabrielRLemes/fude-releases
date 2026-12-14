// Ponte com o ComfyUI local (janela de geracao). Mesmo formato de requisicao da API de projetos (server/api.ts),
// montado pelos adaptadores (electron/main.ts e server/projectsPlugin.ts) sob /api/comfy.
// O front nunca fala direto com o ComfyUI: a CSP do app so permite 'self'.

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildWorkflow,
  extractModels,
  fillDefaults,
  formatPromptError,
  GenError,
  historyImages,
  type GenRequest,
  type ObjectInfo,
} from '../src/core/gen/workflow';
import type { ApiRequest, ApiResponse } from './api';
import { MAX_ASSET_BYTES, SafeFsError } from './fsSafe';

export interface ComfyConfig {
  url: string;
  comfyDir: string;
  extraArgs: string;
}

const json = (status: number, body: unknown): ApiResponse => ({
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
const OFFLINE_MSG = 'ComfyUI offline. Clique em "Iniciar ComfyUI" ou abra-o manualmente.';

export function validUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return (u.protocol === 'http:' || u.protocol === 'https:') && LOOPBACK.has(u.hostname) && u.pathname === '/' && !u.search;
  } catch {
    return false;
  }
}

function findPython(dir: string): string | undefined {
  return [
    path.join(dir, 'scripts', 'venv', 'Scripts', 'python.exe'), // instalador UmeAiRT
    path.join(dir, 'python_embeded', 'python.exe'), // ComfyUI portable
    path.join(dir, 'venv', 'Scripts', 'python.exe'),
    path.join(dir, '.venv', 'Scripts', 'python.exe'),
  ].find((p) => fs.existsSync(p));
}
function findMain(dir: string): string | undefined {
  return [path.join(dir, 'ComfyUI', 'main.py'), path.join(dir, 'main.py')].find((p) => fs.existsSync(p));
}

/** argumentos extras do .bat do instalador UmeAiRT (sem --auto-launch / --listen) */
function detectExtraArgs(dir: string): string {
  try {
    const bat = fs.readFileSync(path.join(dir, 'UmeAiRT-Start-ComfyUI.bat'), 'utf8');
    const m = /main\.py"\s+(.*)$/m.exec(bat);
    if (!m?.[1]) return '';
    return m[1]
      .replace(/--auto-launch/g, '')
      .replace(/--listen\s+\S+/g, '')
      .replace(/--port\s+\S+/g, '')
      .trim()
      .replace(/\s+/g, ' ');
  } catch {
    return '';
  }
}

function defaultConfig(): ComfyConfig {
  const comfyDir = ['D:\\Comfy', 'C:\\Comfy', 'C:\\ComfyUI', 'D:\\ComfyUI'].find((d) => findMain(d) && findPython(d)) ?? '';
  return { url: 'http://127.0.0.1:8188/', comfyDir, extraArgs: comfyDir ? detectExtraArgs(comfyDir) : '' };
}

function loadConfig(file: string): ComfyConfig {
  const d = defaultConfig();
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<ComfyConfig>;
    return {
      url: typeof raw.url === 'string' && validUrl(raw.url) ? raw.url : d.url,
      comfyDir: typeof raw.comfyDir === 'string' ? raw.comfyDir : d.comfyDir,
      extraArgs: typeof raw.extraArgs === 'string' ? raw.extraArgs : d.extraArgs,
    };
  } catch {
    return d;
  }
}

class Offline extends Error {}

export function createComfyApi(configFile: string, log: (msg: string) => void = console.error) {
  let cfg = loadConfig(configFile);
  const clientId = randomUUID();
  let info: ObjectInfo | null = null;
  let startedAt = 0;
  const progress = new Map<string, { value: number; max: number }>();
  let ws: WebSocket | null = null;

  const base = () => cfg.url.replace(/\/+$/, '');
  async function comfy(p: string, init: RequestInit = {}, timeoutMs = 15000): Promise<Response> {
    try {
      // redirect: 'error' = nao sair do loopback seguindo um redirecionamento
      return await fetch(base() + p, { ...init, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      info = null; // pode ter reiniciado com outros nodes/modelos
      if ((e as Error).name === 'TimeoutError') throw new Offline('O ComfyUI não respondeu a tempo.');
      throw new Offline(OFFLINE_MSG);
    }
  }
  async function objectInfo(refresh = false): Promise<ObjectInfo> {
    if (!info || refresh) {
      const r = await comfy('/object_info', {}, 60000);
      if (!r.ok) throw new Offline(`ComfyUI respondeu ${r.status} em /object_info.`);
      info = (await r.json()) as ObjectInfo;
    }
    return info;
  }

  // progresso por passo via websocket do ComfyUI (opcional: sem ele, so ha "na fila"/"gerando")
  function ensureWs() {
    if (typeof WebSocket === 'undefined' || (ws && ws.readyState <= 1)) return;
    try {
      const u = new URL(base() + '/ws');
      u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
      u.searchParams.set('clientId', clientId);
      const sock = new WebSocket(u);
      sock.onmessage = (ev) => {
        if (typeof ev.data !== 'string') return; // previews binarios
        try {
          const m = JSON.parse(ev.data) as { type: string; data?: { prompt_id?: string; value?: number; max?: number } };
          if (m.type === 'progress' && m.data?.prompt_id) progress.set(m.data.prompt_id, { value: m.data.value ?? 0, max: m.data.max ?? 0 });
        } catch {
          /* ignora */
        }
      };
      sock.onclose = () => {
        if (ws === sock) ws = null;
      };
      sock.onerror = () => {};
      ws = sock;
    } catch {
      ws = null;
    }
  }

  function start(): ApiResponse {
    const dir = cfg.comfyDir;
    if (!dir) return json(400, { error: 'Configure a pasta do ComfyUI primeiro.' });
    const py = findPython(dir);
    const main = findMain(dir);
    if (!py || !main) return json(400, { error: `Não achei o Python/main.py do ComfyUI em ${dir}.` });
    const u = new URL(cfg.url);
    const args = ['-s', main, ...cfg.extraArgs.split(/\s+/).filter(Boolean), '--listen', u.hostname === 'localhost' ? '127.0.0.1' : u.hostname.replace(/^\[|\]$/g, ''), '--port', u.port || (u.protocol === 'https:' ? '443' : '80')];
    const env: NodeJS.ProcessEnv = { ...process.env, PYTHONNOUSERSITE: '1', PYTHONUTF8: '1', PATH: `${path.dirname(py)};${process.env.PATH ?? ''}` };
    delete env.PYTHONPATH;
    delete env.ELECTRON_RUN_AS_NODE;
    if (/[\\/]Scripts[\\/]python\.exe$/i.test(py)) env.VIRTUAL_ENV = path.dirname(path.dirname(py));
    // detached: janela de console propria (logs visiveis) e continua aberto se o app fechar
    const child = spawn(py, args, { cwd: dir, env, detached: true, stdio: 'ignore', windowsHide: false });
    child.on('error', (e) => log(`ComfyUI: ${String(e)}`));
    child.unref();
    startedAt = Date.now();
    return json(200, { ok: true });
  }

  type HistEntry = { status?: { status_str?: string; messages?: [string, Record<string, unknown>][] } };
  const history = async (id: string) => ((await (await comfy(`/history/${encodeURIComponent(id)}`)).json()) as Record<string, HistEntry>)[id];

  async function jobStatus(id: string): Promise<ApiResponse> {
    let entry = await history(id);
    if (!entry) {
      const q = await comfy('/queue');
      const queue = (await q.json()) as { queue_running?: unknown[][]; queue_pending?: unknown[][] };
      if (queue.queue_running?.some((x) => x[1] === id)) return json(200, { state: 'running', progress: progress.get(id) ?? null });
      const pending = (queue.queue_pending ?? []).map((x) => x as [number, string]).sort((a, b) => a[0] - b[0]);
      const pos = pending.findIndex((x) => x[1] === id);
      if (pos >= 0) return json(200, { state: 'pending', position: pos + 1 });
      // pode ter terminado entre /history e /queue: confere de novo antes de declarar perdido
      entry = await history(id);
      if (!entry) return json(200, { state: 'lost', error: 'O ComfyUI não conhece este pedido (reiniciou?).' });
    }
    progress.delete(id);
    if (entry.status?.status_str === 'error') {
      const err = entry.status.messages?.find((m) => m[0] === 'execution_error')?.[1];
      const msg = err ? `${String(err.node_type ?? '')}: ${String(err.exception_message ?? '').trim()}` : 'Falha na geração.';
      return json(200, { state: 'error', error: msg });
    }
    const interrupted = entry.status?.messages?.some((m) => m[0] === 'execution_interrupted');
    if (interrupted) return json(200, { state: 'error', error: 'Cancelado.' });
    return json(200, { state: 'done', images: historyImages(entry) });
  }

  return async function handle(req: ApiRequest): Promise<ApiResponse> {
    try {
      const parts = req.path.split('/').filter(Boolean).map(decodeURIComponent);
      const { method } = req;
      if (method !== 'GET' && method !== 'HEAD' && !req.trusted) return json(403, { error: 'Só a partir do editor local.' });
      const [route, arg] = parts;

      if (route === 'status' && method === 'GET') {
        const canStart = !!(cfg.comfyDir && findPython(cfg.comfyDir) && findMain(cfg.comfyDir));
        try {
          const r = await comfy('/system_stats', {}, 2500);
          const s = (await r.json()) as { system?: { comfyui_version?: string }; devices?: { name?: string; vram_total?: number; vram_free?: number }[] };
          const dev = s.devices?.[0];
          startedAt = 0;
          return json(200, { online: true, version: s.system?.comfyui_version ?? '', gpu: dev?.name ?? '', vramTotal: dev?.vram_total ?? 0, vramFree: dev?.vram_free ?? 0, canStart, config: cfg });
        } catch {
          return json(200, { online: false, starting: startedAt > 0 && Date.now() - startedAt < 180000, canStart, config: cfg });
        }
      }
      if (route === 'config' && method === 'PUT') {
        const body = JSON.parse((await req.readBody(16 * 1024)).toString('utf8')) as Partial<ComfyConfig>;
        const next: ComfyConfig = {
          url: String(body.url ?? cfg.url).trim(),
          comfyDir: String(body.comfyDir ?? cfg.comfyDir).trim(),
          extraArgs: String(body.extraArgs ?? cfg.extraArgs).trim(),
        };
        if (!next.url.endsWith('/')) next.url += '/';
        if (!validUrl(next.url)) return json(400, { error: 'Endereço inválido: use http://127.0.0.1:PORTA (só esta máquina).' });
        cfg = next;
        info = null;
        ws?.close();
        ws = null;
        fs.mkdirSync(path.dirname(configFile), { recursive: true });
        fs.writeFileSync(configFile, JSON.stringify(cfg, null, 1));
        return json(200, { ok: true, config: cfg });
      }
      if (route === 'start' && method === 'POST') return start();
      if (route === 'models' && method === 'GET') return json(200, extractModels(await objectInfo(req.query.get('refresh') === '1')));

      if (route === 'upload' && method === 'POST') {
        const original = (req.query.get('name') ?? 'imagem.png').replace(/[^\w.-]+/g, '_').slice(-60);
        const bytes = await req.readBody(MAX_ASSET_BYTES);
        const form = new FormData();
        form.append('image', new Blob([new Uint8Array(bytes)]), `${Date.now().toString(36)}-${original}`);
        form.append('subfolder', 't3vn');
        form.append('type', 'input');
        form.append('overwrite', 'true');
        const r = await comfy('/upload/image', { method: 'POST', body: form }, 60000);
        if (!r.ok) return json(502, { error: `ComfyUI recusou o envio (${r.status}).` });
        const up = (await r.json()) as { name: string; subfolder?: string };
        return json(200, { name: up.subfolder ? `${up.subfolder}/${up.name}` : up.name });
      }

      if (route === 'generate' && method === 'POST') {
        const genReq = JSON.parse((await req.readBody(256 * 1024)).toString('utf8')) as GenRequest;
        const prompt = fillDefaults(buildWorkflow(genReq), await objectInfo());
        ensureWs();
        const r = await comfy('/prompt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt, client_id: clientId }) }, 30000);
        const body = (await r.json().catch(() => ({}))) as { prompt_id?: string };
        if (!r.ok || !body.prompt_id) return json(400, { error: formatPromptError(body, prompt) });
        return json(200, { promptId: body.prompt_id });
      }

      if (route === 'job' && arg && method === 'GET') return await jobStatus(arg);

      if (route === 'cancel' && method === 'POST') {
        const { promptId } = JSON.parse((await req.readBody(4096)).toString('utf8')) as { promptId?: string };
        if (promptId) {
          const hdr = { 'Content-Type': 'application/json' };
          await comfy('/queue', { method: 'POST', headers: hdr, body: JSON.stringify({ delete: [promptId] }) });
          // interrupt direcionado: so para se este pedido for o que esta rodando (nao derruba outro)
          await comfy('/interrupt', { method: 'POST', headers: hdr, body: JSON.stringify({ prompt_id: promptId }) });
        }
        return json(200, { ok: true });
      }

      if (route === 'view' && method === 'GET') {
        const filename = req.query.get('filename') ?? '';
        const type = req.query.get('type') ?? 'output';
        if (!filename || !['output', 'input', 'temp'].includes(type)) return json(400, { error: 'Imagem inválida.' });
        const qs = new URLSearchParams({ filename, subfolder: req.query.get('subfolder') ?? '', type });
        const r = await comfy(`/view?${qs}`, {}, 30000);
        if (!r.ok) return json(r.status === 404 ? 404 : 502, { error: 'Imagem não encontrada no ComfyUI.' });
        return {
          status: 200,
          headers: { 'Content-Type': r.headers.get('content-type') ?? 'image/png', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=3600' },
          bytes: new Uint8Array(await r.arrayBuffer()),
        };
      }
      return json(404, { error: 'Não encontrado.' });
    } catch (e) {
      if (e instanceof Offline) return json(503, { error: e.message });
      if (e instanceof GenError) return json(400, { error: e.message });
      if (e instanceof SafeFsError) return json(e.status, { error: e.message });
      if (e instanceof SyntaxError) return json(400, { error: 'JSON inválido.' });
      log(String(e));
      return json(500, { error: 'Erro interno.' });
    }
  };
}
