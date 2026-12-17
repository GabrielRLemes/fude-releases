import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEmptyProject } from '../core/demo';
import { folderPaths } from '../core/assetFolders';
import { ASSET_EXTS, MAX_ASSET_BYTES } from '../../server/projectFiles';
import { contentProblem, fileProblem, fromInput, importFiles, readDropped } from './importFiles';
import { assetRows, outerRows } from './panels/AssetsPanel';
import { useEditor } from './store';

const state = useEditor.getState;
const gif = () => new Blob(['GIF89a']), words = () => new Blob(['texto comum']);
const file = (name: string, webkitRelativePath = '', size = 12) => ({ name, webkitRelativePath, size, slice: name.startsWith('falso') ? words : gif }) as File;
const uploaded = (f: File) => ({ file: 'hash-' + f.name, kind: 'image' as const });
const uploadAsset = vi.fn(async (_: string, f: File) => uploaded(f));
const entry = (name: string) => ({ name, isFile: true, file: (resolve: (f: File) => void) => resolve(file(name)) });
function directory(name: string, ...pages: unknown[][]) {
  const readEntries = vi.fn((resolve: (entries: unknown[]) => void) => resolve(pages.shift() ?? []));
  return { name, isDirectory: true, createReader: () => ({ readEntries }), readEntries };
}

beforeEach(() => {
  uploadAsset.mockClear();
  useEditor.setState({ store: { ...state().store, uploadAsset } });
  state().openProject('teste', createEmptyProject('teste'));
});
afterEach(() => { useEditor.setState({ store: useEditor.getInitialState().store }); });

it('lê entradas de todas as raízes no evento e esgota as páginas, inclusive depois de 100 arquivos', async () => {
  const empty = directory('Vazia');
  const root = directory('Fundo', Array.from({ length: 100 }, (_, i) => entry(i + '.png')),
    [directory('Noite', [entry('Lua.png'), empty])]);
  let live = true;
  const items = [root, entry('Sol.png')].map(e => ({ kind: 'file', webkitGetAsEntry: () => {
    if (!live) throw new Error('DataTransfer expirou');
    return e;
  } }));
  const reading = readDropped({ items } as unknown as DataTransfer);
  live = false;
  const batch = await reading;
  expect(root.readEntries).toHaveBeenCalledTimes(3);
  expect(empty.readEntries).toHaveBeenCalledTimes(1);
  expect(batch.items).toHaveLength(102);
  expect(batch.items.slice(-2)).toEqual([{ file: file('Lua.png'), folder: 'Fundo/Noite' }, { file: file('Sol.png'), folder: '' }]);
  expect(batch.folders).toEqual(['Fundo', 'Fundo/Noite', 'Fundo/Noite/Vazia']);
  const before = state().project;
  const { added, skipped } = await importFiles(batch.items, 'Arte', { folders: batch.folders });
  expect(skipped).toEqual([]);
  expect(added.at(-2)).toMatchObject({ name: 'Lua', folder: 'Arte/Fundo/Noite' });
  expect(added.at(-1)).toMatchObject({ name: 'Sol', folder: 'Arte' });
  expect(folderPaths(state().project!)).toContain('Arte/Fundo/Noite/Vazia');
  state().undo();
  expect(state().project).toEqual(before);
  expect(state().canUndo).toBe(false);
});

it('aceita só pastas vazias, sem upload, e permite desfazer', async () => {
  await importFiles([], '', { folders: ['Dia', 'Noite/Chuva'] });
  expect(folderPaths(state().project!)).toEqual(['Dia', 'Noite', 'Noite/Chuva']);
  expect(uploadAsset).not.toHaveBeenCalled();
  state().undo();
  expect(state().project!.folders).toBeUndefined();
});

it('mantém o caminho do seletor de pasta e as alterações do inspetor no mesmo passo', async () => {
  const batch = fromInput([file('Luz.01.JPG', 'Cenas/Dia/Luz.01.JPG')] as unknown as FileList);
  const before = state().project;
  const { added } = await importFiles(batch.items, 'Fundos', {
    onCommit: (p, assets) => { p.meta.title = assets[0]!.name; },
  });
  expect(added[0]).toMatchObject({ name: 'Luz.01', folder: 'Fundos/Cenas/Dia' });
  expect(state().project!.meta.title).toBe('Luz.01');
  state().undo();
  expect(state().project).toEqual(before);
});

it('rejeita extensão e tamanho antes do envio e registra falhas individuais', async () => {
  for (const ext in ASSET_EXTS) expect(fileProblem(file('a.' + ext, '', MAX_ASSET_BYTES))).toBeUndefined();
  uploadAsset.mockRejectedValueOnce(new Error('Sem espaço'));
  const onProgress = vi.fn();
  const files = [file('x.exe'), file('a.jpg', '', MAX_ASSET_BYTES + 1), file('b.png'), file('c.gif')];
  const result = await importFiles(files.map(file => ({ file })), '', { onProgress });
  expect(uploadAsset).toHaveBeenCalledTimes(2);
  expect(result.skipped.map(x => x.name)).toEqual(['x.exe', 'a.jpg', 'b.png']);
  expect(result.skipped[2]?.reason).toBe('Sem espaço');
  expect(result.added.map(x => x.name)).toEqual(['c']);
  expect(result.added[0]).not.toHaveProperty('folder');
  expect(onProgress.mock.calls).toEqual([[1, 4], [2, 4], [3, 4], [4, 4]]);
});

it('limita a três envios simultâneos sem reordenar o lote', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  for (let i = 0; i < 3; i++) uploadAsset.mockImplementationOnce(async (_, f) => { await gate; return uploaded(f); });
  const items = ['1', '2', '3', '4', '5'].map(n => ({ file: file(n + '.png') }));
  const pending = importFiles(items, '');
  await vi.waitFor(() => expect(uploadAsset).toHaveBeenCalledTimes(3));
  release();
  expect((await pending).added.map(a => a.name)).toEqual(['1', '2', '3', '4', '5']);
});

it.each(['outro', 'teste'])('descarta o lote ao trocar ou reabrir a sessão (%s)', async ref => {
  const pending = importFiles([{ file: file('a.jpg') }], 'Outra', { folders: ['Vazia'] });
  state().openProject(ref, state().project!);
  const before = state().project;
  const result = await pending;
  expect(result.added).toHaveLength(0);
  expect(result.skipped).toHaveLength(1);
  expect(state().project).toBe(before);
  expect(state().canUndo).toBe(false);
});

it('não monta filhos fechados e revela só os caminhos do filtro sem mudar a expansão', () => {
  const p = createEmptyProject('teste');
  p.folders = ['Arte/Noite', 'Vazia'];
  p.assets = Array.from({ length: 500 }, (_, i) => ({
    id: String(i), name: 'Cena ' + i, folder: 'Arte/Noite', file: i + '.jpg', kind: 'image',
  }));
  p.assets.push({ name: 'Chuva', id: 'a', kind: 'audio', file: 'chuva.ogg' });
  const closed = new Set<string>();
  expect(assetRows(p, closed, '', '').map(r => r.name)).toEqual(['Arte', 'Vazia', 'Chuva']);
  const rows = assetRows(p, closed, 'cena 498', 'image');
  expect(rows.map(r => r.name)).toEqual(['Arte', 'Noite', 'Cena 498']);
  expect(outerRows(rows).map(r => r.name)).toEqual(['Arte']);
  expect(assetRows(p, closed, '', 'audio').map(r => r.name)).toEqual(['Chuva']);
  expect(closed.size).toBe(0);
});

it('recusa arquivo vazio e texto renomeado para imagem', async () => {
  expect(fileProblem(file('a.png', '', 0))).toBe('O arquivo está vazio.');
  expect(await contentProblem(file('falso.png'))).toBe('Não é uma imagem de verdade.');
  expect(await contentProblem(file('boa.png'))).toBeUndefined();
  expect(await contentProblem(file('falso.mp3'))).toBeUndefined();
  const video = (head: string) => ({ name: 'v.mp4', size: 12, slice: () => new Blob([head]) }) as unknown as File;
  expect(await contentProblem(video('\0\0\0\x08free\0\0'))).toBeUndefined();
  expect(await contentProblem(video('\0\0\0\x18ftypisom'))).toBeUndefined();
  expect(await contentProblem(video('ola mundo!!!'))).toBe('Não é um vídeo de verdade.');
});
