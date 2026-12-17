import type { Project } from './types';

const MAX_DEPTH = 8;
const MAX_SEGMENT = 80;
const MAX_PATH = 180;
// Reserva espaço para a barra, um nome, o desempate " (20000)" e a extensão.
const MAX_FOLDER = MAX_PATH - 16;
const reserved = /^(con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i;
const key = (path: string) => path.normalize('NFC').toUpperCase();
const join = (parent: string, name: string) => parent ? parent + '/' + name : name;
const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const leaf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const inside = (path: string, folder: string) => path === folder || path.startsWith(folder + '/');

function segment(value: unknown, limit: number) {
  const raw = typeof value === 'string' ? value.normalize('NFC') : '';
  const name = raw.slice(0, limit).replace(/[<>:"/\\|?*\x00-\x1f\ud800-\udfff]/gu, '_').replace(/[. ]+$/, '_') || '_';
  return reserved.test(name) ? '_' + name.slice(1) : name;
}

export const normalizeFolderName = (name: unknown) => segment(name, MAX_SEGMENT);

/** Raiz = ''. Tolera pastas vindas de um projeto editado à mão. */
export function normalizeFolder(value: unknown): string {
  if (typeof value !== 'string') return '';
  let path = '';
  for (const part of value.split(/[\\/]+/).filter(Boolean).slice(0, MAX_DEPTH)) {
    const room = MAX_FOLDER - path.length - (path ? 1 : 0);
    if (room < 1) break;
    path = join(path, segment(part, Math.min(room, MAX_SEGMENT)));
  }
  return path;
}

export interface FolderNode {
  path: string;
  name: string;
  /** Inclui os arquivos das subpastas. */
  count: number;
  children: FolderNode[];
}

/** A primeira grafia de cada pasta vale para a árvore toda. */
function indexFolders(project: Project) {
  const root: FolderNode = { path: '', name: '', children: [], count: 0 };
  const nodes = new Map<string, FolderNode>();
  function add(value: unknown, count: number) {
    let node = root;
    node.count += count;
    const path = normalizeFolder(value);
    if (path) for (const part of path.split('/')) {
      // A grafia já registrada pode ocupar mais espaço (por exemplo, SS em vez de ß).
      const room = MAX_FOLDER - node.path.length - (node.path ? 1 : 0);
      if (room < 1) break;
      const name = part.length <= room ? part : segment(part, room);
      const next = join(node.path, name);
      const id = key(next);
      let child = nodes.get(id);
      if (!child) {
        child = { path: next, name, count: 0, children: [] };
        nodes.set(id, child);
        node.children.push(child);
      }
      node = child;
      node.count += count;
    }
    return node.path;
  }
  const explicit = Array.isArray(project.folders) ? project.folders.map(f => add(f, 0)) : [];
  const folders = project.assets.map(a => add(a.folder, 1));
  return { root, nodes, folders, explicit };
}

export const folderTree = (project: Project) => indexFolders(project).root;
export const folderPaths = (project: Project) => [...indexFolders(project).nodes.values()].map(n => n.path);

function apply(project: Project, paths: string[], folders: string[]) {
  const unique = [...new Set(paths.filter(Boolean))];
  if (unique.length) {
    if (!Array.isArray(project.folders) || project.folders.length !== unique.length
      || unique.some((p, i) => project.folders![i] !== p)) project.folders = unique;
  } else if (project.folders !== undefined && (!Array.isArray(project.folders) || project.folders.length)) delete project.folders;
  project.assets.forEach((a, i) => {
    if (folders[i]) a.folder = folders[i];
    else if (a.folder !== undefined) delete a.folder;
  });
}

/** Só corrige campos de pasta inválidos. Não cria campos nos projetos antigos. */
export function normalizeAssetFolders(project: Project) {
  const { explicit, folders } = indexFolders(project);
  apply(project, explicit, folders);
}

function resolve(nodes: Map<string, FolderNode>, path: string) {
  const normalized = normalizeFolder(path);
  if (!normalized) return '';
  const node = nodes.get(key(normalized));
  if (!node) throw new Error('Pasta não encontrada.');
  return node.path;
}

// Pastas e arquivos disputam o mesmo nome no Windows.
function names(taken: Set<string>) {
  const counters = new Map<string, number>();
  return (parent: string, name: string, ext = '') => {
    const room = Math.min(MAX_SEGMENT, (ext ? MAX_PATH : MAX_FOLDER) - (parent ? parent.length + 1 : 0)) - ext.length;
    if (parent && parent.split('/').length >= MAX_DEPTH && !ext) throw new Error('Use até 8 níveis de pastas.');
    const id = key(join(parent, segment(name, Math.max(1, room)) + ext));
    for (let i = counters.get(id) ?? 1; ; i++) {
      const suffix = i === 1 ? '' : ' (' + i + ')';
      if (room <= suffix.length) throw new Error('Caminho longo demais. Encurte o nome de uma pasta.');
      const path = join(parent, segment(name, room - suffix.length) + suffix + ext);
      if (taken.has(key(path))) continue;
      counters.set(id, i + 1);
      taken.add(key(path));
      return path;
    }
  };
}

/** Devolve só o nome, sem a pasta pai. */
export function freeFolderName(project: Project, parent: string, name: string) {
  const { nodes } = indexFolders(project);
  return leaf(names(new Set(nodes.keys()))(resolve(nodes, parent), name));
}

/** As operações abaixo alteram o rascunho do histórico e devolvem o caminho resultante. */
export function createFolder(project: Project, parent: string, name: string) {
  const { nodes, folders } = indexFolders(project);
  const path = names(new Set(nodes.keys()))(resolve(nodes, parent), name);
  apply(project, [...nodes.values()].map(n => n.path).concat(path), folders);
  return path;
}

function relocate(project: Project, source: string, destination?: string, name?: string) {
  const { nodes, folders } = indexFolders(project);
  const from = resolve(nodes, source);
  if (!from) throw new Error('A raiz não pode ser alterada.');
  const parent = destination === undefined ? parentOf(from) : resolve(nodes, destination);
  if (inside(parent, from)) throw new Error('Não é possível mover uma pasta para dentro dela mesma.');
  const keep: string[] = [];
  const moved: string[] = [];
  for (const node of nodes.values()) (inside(node.path, from) ? moved : keep).push(node.path);
  const reserve = names(new Set(keep.map(key)));
  const paths = new Map<string, string>();
  // Ao apagar, cada filha sobe com um nome livre, sem misturar duas pastas.
  const remove = destination === undefined && name === undefined;
  for (const path of moved) {
    if (remove && path === from) {
      paths.set(path, parent);
      continue;
    }
    const target = path === from ? parent : paths.get(parentOf(path))!;
    const next = reserve(target, path === from ? name ?? leaf(path) : leaf(path));
    paths.set(path, next);
    keep.push(next);
  }
  apply(project, keep, folders.map(f => paths.get(f) ?? f));
  return paths.get(from)!;
}

export const renameFolder = (project: Project, path: string, name: string) => relocate(project, path, undefined, name);
export const moveFolder = (project: Project, path: string, parent: string) => relocate(project, path, parent);
export const deleteFolder = (project: Project, path: string) => relocate(project, path);

export function moveAssets(project: Project, ids: Iterable<string>, destination: string) {
  const { nodes, folders } = indexFolders(project);
  const target = resolve(nodes, destination);
  const selected = new Set(ids);
  apply(project, [...nodes.values()].map(n => n.path), folders.map((f, i) => selected.has(project.assets[i]!.id) ? target : f));
}

/** Um caminho por arquivo físico, na ordem do catálogo. Nunca muda o nome interno. */
export function assetPaths(project: Project): Map<string, string> {
  const { nodes, folders } = indexFolders(project);
  const reserve = names(new Set(nodes.keys()));
  const result = new Map<string, string>();
  project.assets.forEach(({ file, name }, i) => {
    if (result.has(file)) return;
    const ext = file.slice(file.lastIndexOf('.'));
    const stem = typeof name === 'string' && name.toLowerCase().endsWith(ext.toLowerCase()) ? name.slice(0, -ext.length) : name;
    result.set(file, reserve(folders[i]!, stem, ext));
  });
  return result;
}
