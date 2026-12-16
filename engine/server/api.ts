// API de projetos agnostica de framework (app-windows D2 + R1).
// Adaptadores finos: server/projectsPlugin.ts (Vite/http) e electron/main.ts (protocol.handle).
// A confianca de escrita e decidida pelo adaptador (`trusted`), pois cada transporte tem sua regra.

import fs from 'node:fs';
import { createSafeProjects, MAX_ASSET_BYTES, MAX_PROJECT_BYTES, SafeFsError } from './fsSafe';

const MAX_EDITOR_BYTES = 512 * 1024;

export interface ApiRequest {
  method: string;
  /** caminho depois de /api/projects (ex.: '/demo/assets/abc.png'), ainda percent-encoded */
  path: string;
  query: URLSearchParams;
  /** valor do header Range, se houver */
  range: string | null;
  /** o adaptador ja verificou origem + header X-VN-Editor */
  trusted: boolean;
  /** le o corpo abortando ao passar de `limit` bytes (lanca SafeFsError 413) */
  readBody(limit: number): Promise<Buffer>;
}

export type ApiResponse =
  | { status: number; headers: Record<string, string>; body: string }
  | { status: number; headers: Record<string, string>; file: { path: string; start: number; end: number } }
  | { status: number; headers: Record<string, string>; bytes: Uint8Array };

const json = (status: number, body: unknown): ApiResponse => ({
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});

/** Interpreta um header Range de um unico intervalo. null = ignorar (servir inteiro); 'invalid' = 416. */
export function parseRange(header: string | null, size: number): { start: number; end: number } | null | 'invalid' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null; // multiplos intervalos ou unidade desconhecida: RFC 9110 permite ignorar
  const [, a = '', b = ''] = m;
  if (a === '' && b === '') return 'invalid';
  let start: number;
  let end: number;
  if (a === '') {
    const n = Number(b);
    if (n === 0) return 'invalid';
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(a);
    end = b === '' ? size - 1 : Math.min(Number(b), size - 1);
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || start > end) return 'invalid';
  return { start, end };
}

export function createProjectsApi(projectsRoot: string | ReturnType<typeof createSafeProjects>, log: (msg: string) => void = console.error) {
  const store = typeof projectsRoot === 'string' ? createSafeProjects(projectsRoot) : projectsRoot;

  return async function handle(req: ApiRequest): Promise<ApiResponse> {
    try {
      const parts = req.path.split('/').filter(Boolean).map(decodeURIComponent);
      const { method } = req;
      const isWrite = method !== 'GET' && method !== 'HEAD';
      if (isWrite && !req.trusted) return json(403, { error: 'Escrita só a partir do editor local.' });

      if (parts.length === 0 && method === 'GET') return json(200, { projects: store.list() });
      const [name, sub, file] = parts;
      if (!name) return json(404, { error: 'Não encontrado.' });

      if (parts.length === 1 && method === 'POST' && name === 'create') {
        return json(200, store.create(req.query.get('name') ?? '', JSON.parse((await req.readBody(MAX_PROJECT_BYTES)).toString())));
      }
      if (parts.length === 1 && method === 'PUT') {
        store.writeProject(name, (await req.readBody(MAX_PROJECT_BYTES)).toString());
        return json(200, { ok: true });
      }
      if (parts.length === 2 && method === 'POST') {
        // A primeira abertura pode migrar o legado. Exige a mesma origem de uma escrita.
        if (sub === 'load') return json(200, store.load(name));
        if (sub === 'forget') {
          store.forget(name);
          return json(200, null);
        }
        if (sub === 'pack') {
          const editor = (await req.readBody(MAX_EDITOR_BYTES)).toString();
          await store.pack(name, editor || undefined);
          return json(200, null);
        }
        if (sub === 'resolve') return json(200, await store.resolve(name, JSON.parse((await req.readBody(1024)).toString())?.keep));
        if (sub === 'duplicate' || sub === 'recover') {
          const body = JSON.parse((await req.readBody(1024)).toString());
          return json(200, sub === 'duplicate' ? store.duplicate(name, body?.name) : store.recover(name, body?.from));
        }
      }
      if (sub === 'assets' && parts.length === 2 && method === 'POST') {
        const original = req.query.get('name') ?? '';
        const body = await req.readBody(MAX_ASSET_BYTES);
        return json(200, store.writeAsset(name, original, body));
      }
      if (sub === 'assets' && parts.length === 2 && method === 'GET') {
        return json(200, { files: store.listAssets(name) });
      }
      if (sub === 'assets' && file && parts.length === 3 && method === 'GET') {
        const a = store.assetPath(name, file);
        const size = fs.statSync(a.path).size;
        const base = { 'Content-Type': a.mime, 'X-Content-Type-Options': 'nosniff', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' };
        const r = parseRange(req.range, size);
        if (r === 'invalid') return { status: 416, headers: { ...base, 'Content-Range': `bytes */${size}` }, body: '' };
        if (r) {
          return {
            status: 206,
            headers: { ...base, 'Content-Range': `bytes ${r.start}-${r.end}/${size}`, 'Content-Length': String(r.end - r.start + 1) },
            file: { path: a.path, ...r },
          };
        }
        return { status: 200, headers: { ...base, 'Content-Length': String(size) }, file: { path: a.path, start: 0, end: Math.max(0, size - 1) } };
      }
      return json(405, { error: 'Método não permitido.' });
    } catch (e) {
      if (e instanceof SafeFsError) return json(e.status, { error: e.message });
      if (e instanceof SyntaxError) return json(400, { error: 'JSON inválido.' });
      if (e instanceof URIError) return json(400, { error: 'Caminho inválido.' });
      log(String(e));
      return json(500, { error: 'Erro interno.' });
    }
  };
}
