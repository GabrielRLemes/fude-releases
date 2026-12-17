import { normalizeAssetFolders, normalizeFolder } from '../core/assetFolders';
import { newId } from '../core/ids';
import type { Asset, Project } from '../core/types';
import { useEditor } from './store';

export const FOLDERS = {
  backgrounds: 'Fundos', masks: 'Máscaras', characters: 'Personagens',
  music: 'Áudio/Música', sfx: 'Áudio/Efeitos', voice: 'Áudio/Vozes',
} as const;

export type ImportItem = { file: File; folder?: string };
type Skipped = { name: string; reason: string };
export type ImportBatch = { items: ImportItem[]; folders: string[]; skipped: Skipped[] };
type ImportOptions = {
  folders?: string[];
  onProgress?: (done: number, total: number) => void;
  /** Para criar nodes e expressões no mesmo passo de desfazer. */
  onCommit?: (project: Project, added: Asset[]) => void;
};

const join = (parent: string, name: string) => [parent, name].filter(Boolean).join('/');
export const suggestedName = (file: File) => file.name.replace(/\.[^.]+$/, '') || file.name;

// O servidor confere de novo (server/projectFiles.ts).
export function fileProblem(file: File) {
  if (file.name.lastIndexOf('.') < 1 || !/\.(png|jpe?g|gif|webp|mp3|ogg|wav|mp4|webm)$/i.test(file.name)) return 'Formato não aceito.';
  if (file.size > 50 * 1024 * 1024) return 'Passa de 50 MB.';
  if (!file.size) return 'O arquivo está vazio.';
}

const IMAGE = [/^\x89PNG/, /^\xff\xd8\xff/, /^GIF8/, /^RIFF.{4}WEBP/s];
const VIDEO = [/^.{4}(ftyp|free|skip|wide|mdat|moov)/s, /^\x1a\x45\xdf\xa3/]; // MP4 pode abrir com outra caixa antes de ftyp
/** Arquivo renomeado à mão (texto.png). JPG com nome .png abre normalmente e passa; áudio tem cabeçalhos demais para julgar. */
export async function contentProblem(file: File) {
  const kinds = /\.(png|jpe?g|gif|webp)$/i.test(file.name) ? IMAGE : /\.(mp4|webm)$/i.test(file.name) ? VIDEO : null;
  if (!kinds) return;
  const head = String.fromCharCode(...new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  if (!kinds.some(k => k.test(head))) return kinds === IMAGE ? 'Não é uma imagem de verdade.' : 'Não é um vídeo de verdade.';
}

export function fromInput(files: FileList): ImportBatch {
  const items = Array.from(files, file => {
    const path = file.webkitRelativePath || '';
    return { file, folder: path.substring(0, path.lastIndexOf('/')) };
  });
  return { items, folders: [...new Set(items.map(i => i.folder).filter(Boolean))], skipped: [] };
}

export async function readDropped(data: DataTransfer): Promise<ImportBatch> {
  // O Chromium fecha o acesso ao DataTransfer assim que o evento drop termina.
  if (!data.items?.length) return fromInput(data.files);
  const roots = Array.from(data.items).filter(i => i.kind === 'file').map(i => {
    const entry = i.webkitGetAsEntry?.();
    return entry ? { entry } : { file: i.getAsFile() };
  });
  if (!roots.length) return fromInput(data.files);
  const batch: ImportBatch = { items: [], folders: [], skipped: [] };

  async function visit(entry: FileSystemEntry, parent: string) {
    const path = join(parent, entry.name);
    try {
      if (entry.isFile) {
        const file = await new Promise<File>((ok, fail) => (entry as FileSystemFileEntry).file(ok, fail));
        batch.items.push({ file, folder: parent });
      } else if (entry.isDirectory) {
        batch.folders.push(path);
        const reader = (entry as FileSystemDirectoryEntry).createReader();
        for (;;) {
          const entries = await new Promise<FileSystemEntry[]>((ok, fail) => reader.readEntries(ok, fail));
          if (!entries.length) break;
          for (const child of entries) await visit(child, path);
        }
      }
    } catch {
      batch.skipped.push({ name: path, reason: 'Não foi possível ler.' });
    }
  }

  for (const root of roots) {
    if (root.entry) await visit(root.entry, '');
    else if (root.file) batch.items.push({ file: root.file });
    else batch.skipped.push({ name: 'Arquivo', reason: 'Não foi possível ler.' });
  }
  return batch;
}

export async function importFiles(items: ImportItem[], destination: string, opts: ImportOptions = {}) {
  const { opens, projectName, project, store, commit } = useEditor.getState();
  const sameSession = () => {
    const now = useEditor.getState();
    return now.opens === opens && now.projectName === projectName && now.project?.meta.projectId === project?.meta.projectId;
  };
  const cancelled = (reason: string) => ({ added: [] as Asset[], skipped: items.map(({ file }) => ({ name: file.name, reason })) });
  if (!projectName || !project) return cancelled('Abra um projeto primeiro.');

  const target = (path = '') => normalizeFolder(join(destination, path));
  const results: (Asset | Skipped)[] = [];
  let next = 0;
  let done = 0;
  async function worker(ref: string) {
    while (next < items.length && sameSession()) {
      const index = next++;
      const { file, folder } = items[index]!;
      const name = file.name;
      let reason = fileProblem(file);
      if (!reason) reason = await contentProblem(file).catch(() => 'Não foi possível ler.');
      if (reason) results[index] = { name, reason };
      else {
        try {
          const result = await store.uploadAsset(ref, file);
          const path = target(folder);
          results[index] = { ...result, id: newId('asset'), name: suggestedName(file), ...(path && { folder: path }) };
        } catch (e) {
          results[index] = { name, reason: e instanceof Error ? e.message : 'Falha ao enviar.' };
        }
      }
      opts.onProgress?.(++done, items.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, items.length) }, () => worker(projectName)));
  if (!sameSession()) return cancelled('O projeto mudou durante a importação.');

  const added = results.filter((r): r is Asset => 'id' in r);
  const skipped = results.filter((r): r is Skipped => 'reason' in r);
  const folders = new Set((opts.folders ?? []).map(target).filter(Boolean));
  for (const asset of added) if (asset.folder) folders.add(asset.folder);
  if (added.length || folders.size) commit('Importar arquivos', p => {
    p.assets.push(...added);
    if (folders.size) {
      p.folders = [...(p.folders ?? []), ...folders];
      normalizeAssetFolders(p);
    }
    opts.onCommit?.(p, added);
  });
  return { added, skipped };
}
