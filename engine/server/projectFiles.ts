// Operacoes de arquivo contidas em projects/<nome> (R1.10 + R2.3).
// Regras: nome de projeto restrito; nenhum componente pode ser symlink/junction; arquivos novos so em
// diretorio pai cujo realpath esteja dentro do realpath(projectDir); gravacao atomica de JSON com .bak.

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

import type { Project } from '../src/core/types';
import { normalizeAssetFolders } from '../src/core/assetFolders';
import { repairProject } from '../src/core/repair';
export const ASSET_EXTS: Record<string, { kind: 'image' | 'audio' | 'video'; mime: string }> = {
  png: { kind: 'image', mime: 'image/png' },
  jpg: { kind: 'image', mime: 'image/jpeg' },
  jpeg: { kind: 'image', mime: 'image/jpeg' },
  webp: { kind: 'image', mime: 'image/webp' },
  gif: { kind: 'image', mime: 'image/gif' },
  mp3: { kind: 'audio', mime: 'audio/mpeg' },
  ogg: { kind: 'audio', mime: 'audio/ogg' },
  wav: { kind: 'audio', mime: 'audio/wav' },
  mp4: { kind: 'video', mime: 'video/mp4' },
  webm: { kind: 'video', mime: 'video/webm' },
};
export const MAX_ASSET_BYTES = 50 * 1024 * 1024;
export const MAX_PROJECT_BYTES = 20 * 1024 * 1024;
const ASSET_FILE_RE = /^[a-f0-9]{24}\.[a-z0-9]{2,5}$/;

export class SafeFsError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}


export function assertNoLinks(root: string, target: string): void {
  // checa cada componente de root ate target (inclusive os existentes)
  const rel = path.relative(root, target);
  if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw new SafeFsError(400, 'Caminho fora da pasta de projetos.');
  let cur = root;
  const parts = rel === '' ? [] : rel.split(path.sep);
  for (const part of ['', ...parts]) {
    cur = part ? path.join(cur, part) : cur;
    let st: fs.Stats;
    try {
      st = fs.lstatSync(cur);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      return; // daqui pra frente nao existe ainda
    }
    if (st.isSymbolicLink() || (st.isFile() && st.nlink > 1)) throw new SafeFsError(400, 'Links simbólicos/junctions não são permitidos.');
  }
}


export function checkLength(target: string) {
  if (path.resolve(target).length >= 260) throw new SafeFsError(400, 'Caminho longo demais. Escolha uma pasta mais próxima da raiz.');
}

export function checkPath(target: string) {
  assertNoLinks(path.parse(target).root, target);
  if (fs.existsSync(target) && path.relative(target, fs.realpathSync(target))) {
    throw new SafeFsError(400, 'Caminho redirecionado.');
  }
}

export function checkName(name: string) {
  if (typeof name !== 'string' || !name || name.length > 180 || /[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(name)
      || /^(con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i.test(name)) {
    throw new SafeFsError(400, 'Nome de projeto inválido.');
  }
}

export function checkAsset(file: string) {
  const ext = path.extname(file).slice(1);
  if (!ASSET_FILE_RE.test(file) || !Object.hasOwn(ASSET_EXTS, ext)) throw new SafeFsError(400, 'Nome de asset inválido.');
  return ASSET_EXTS[ext]!;
}

/**
 * Objeto com chave "toString" ou "valueOf" faz String() e `${}` lançarem em qualquer canto da engine.
 * `assets[].source.meta` é do gerador, com chaves livres, e nenhum código o converte em texto: fica intacto.
 */
function dropUnsafeKeys(project: Project) {
  const keep = new Set<unknown>(Array.isArray(project?.assets) ? project.assets.map(a => a?.source?.meta) : []);
  const stack: unknown[] = [project];
  while (stack.length) {
    const value = stack.pop();
    if (!value || typeof value !== 'object' || keep.has(value)) continue;
    if (!Array.isArray(value)) for (const key of ['toString', 'valueOf']) if (Object.hasOwn(value, key)) delete (value as Record<string, unknown>)[key];
    for (const child of Object.values(value)) stack.push(child);
  }
}

export function parseProject(json: string): Project {
  if (Buffer.byteLength(json) > MAX_PROJECT_BYTES) throw new SafeFsError(413, 'Projeto grande demais.');
  const p = JSON.parse(json) as Project;
  // A chave pode vir escrita com escape ("to\u0053tring"): sem "\u" nem os nomes no texto, não há o que tirar.
  if (json.includes('\\u') || /toString|valueOf/.test(json)) dropUnsafeKeys(p);
  if (p?.formatVersion !== 1) throw new SafeFsError(400, 'formatVersion inválida.');
  const id = (v: { id: string }) => typeof v?.id === 'string' && !!v.id;
  if (typeof p.meta?.projectId !== 'string' || !p.meta.projectId || typeof p.meta.title !== 'string'
    || !Number.isInteger(p.meta.revision) || !Number.isFinite(p.meta.resolution?.w) || !Number.isFinite(p.meta.resolution?.h)
    || !Array.isArray(p.assets) || !p.assets.every(a => id(a) && typeof a.file === 'string' && checkAsset(a.file).kind === a.kind)
    || !Array.isArray(p.characters) || !p.characters.every(c => id(c) && Array.isArray(c.expressions) && c.expressions.every(id))
    || !Array.isArray(p.variables) || !p.variables.every(id)
    || !Array.isArray(p.graphs) || !p.graphs.every(g => id(g) && Array.isArray(g.nodes)
      && g.nodes.every(n => id(n) && n.position && n.data && typeof n.type === 'string')
      && Array.isArray(g.edges) && g.edges.every(id) && (g.frames === undefined || Array.isArray(g.frames)))) {
    throw new SafeFsError(400, 'Projeto inválido.');
  }
  normalizeAssetFolders(p);
  repairProject(p);
  return p;
}

export function readValid(file: string) {
  checkPath(file);
  const st = fs.statSync(file);
  if (!st.isFile() || st.size > MAX_PROJECT_BYTES) throw new SafeFsError(400, 'Arquivo de projeto inválido.');
  const json = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(file));
  return { json, project: parseProject(json) };
}

// Publicação exclusiva na migração. Um destino concorrente nunca é substituído.
export function atomic(file: string, json: string, exclusive = false) {
  checkLength(file);
  checkPath(file);
  const tmp = path.join(path.dirname(file), randomUUID() + '.tmp');
  checkLength(tmp);
  const fd = fs.openSync(tmp, 'wx');
  try {
    try {
      fs.writeFileSync(fd, json);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (fs.readFileSync(tmp, 'utf8') !== json) throw new SafeFsError(500, 'Falha na conferência da gravação.');
    if (exclusive) fs.linkSync(tmp, file);
    else fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
