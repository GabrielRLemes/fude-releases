import { describe, expect, it } from 'vitest';
import { edit, History } from '../editor/history';
import { createEmptyProject } from './demo';
import {
  assetPaths, createFolder, deleteFolder, folderPaths, folderTree, freeFolderName, moveAssets, moveFolder,
  normalizeAssetFolders, normalizeFolder, normalizeFolderName, renameFolder,
} from './assetFolders';

function sample() {
  const p = createEmptyProject();
  p.folders = ['Arte/Vazia', 'Sons'];
  p.assets = ['arte/Fotos', 'Arte', ''].map((folder, i) => ({
    id: String(i), kind: 'image', file: String(i).repeat(24) + '.png', name: 'Café', folder,
  }));
  return p;
}

describe('Pastas do catálogo', () => {
  it('conta descendentes e mantém vazias, sem mudar o projeto na consulta', () => {
    const p = sample();
    const before = structuredClone(p);
    expect(folderTree(p)).toMatchObject({ path: '', count: 3, children: [
      { path: 'Arte', count: 2, children: [{ name: 'Vazia', count: 0 }, { path: 'Arte/Fotos', count: 1 }] },
      { name: 'Sons', count: 0 },
    ] });
    expect(freeFolderName(p, 'arte', 'FOTOS')).toBe('FOTOS (2)');
    expect(p).toEqual(before);
  });

  it('cria, renomeia, move e desfaz com os patches do editor', () => {
    const p = sample();
    const history = new History();
    const { next, entry } = edit(p, 'Organizar', draft => {
      const dest = createFolder(draft, '', 'Sons');
      expect(dest).toBe('Sons (2)');
      const path = renameFolder(draft, 'ARTE', 'Imagens');
      expect(moveFolder(draft, path, dest)).toBe('Sons (2)/Imagens');
      moveAssets(draft, ['1', '2'], 'Sons');
    });
    expect(next.assets.map(a => a.folder)).toEqual(['Sons (2)/Imagens/Fotos', 'Sons', 'Sons']);
    expect(folderPaths(next)).toContain('Sons (2)/Imagens/Vazia');
    history.push(entry);
    expect(history.step(next, false)?.next).toEqual(p);
    expect(history.step(p, true)?.next).toEqual(next);
  });

  it('recusa ciclos e excesso de profundidade sem mexer no rascunho', () => {
    const p = sample();
    p.folders!.push('1/2/3/4/5/6/7');
    const before = structuredClone(p);
    for (const to of ['Arte', 'arte/FOTOS', '1/2/3/4/5/6/7']) expect(() => moveFolder(p, 'Arte', to)).toThrow();
    expect(() => deleteFolder(p, '')).toThrow();
    expect(p).toEqual(before);
  });

  it('apagar sobe arquivos e subpastas sem misturar homônimos', () => {
    const p = sample();
    createFolder(p, '', 'Fotos');
    expect(deleteFolder(p, 'Arte')).toBe('');
    expect(folderPaths(p)).toEqual(['Sons', 'Fotos', 'Vazia', 'Fotos (2)']);
    expect(p.assets.map(a => a.folder)).toEqual(['Fotos (2)', undefined, undefined]);
    moveAssets(p, ['0'], '');
    expect(folderPaths(p)).toContain('Fotos (2)');
  });

  it('tolera metadados malformados e não acrescenta campos a projetos antigos', () => {
    const old = createEmptyProject();
    normalizeAssetFolders(old);
    expect(old).not.toHaveProperty('folders');
    const p = sample();
    Object.assign(p, { folders: [null, 2, '../A', '_/a', {}, ''] });
    Object.assign(p.assets[0]!, { folder: ['A'] });
    normalizeAssetFolders(p);
    expect(p.folders).toEqual(['_/A']);
    expect(p.assets[0]).not.toHaveProperty('folder');
    Object.assign(p, { folders: 'não é lista' });
    expect(folderPaths(p)).toEqual(['Arte']);
    expect(normalizeFolder('1\\2///3/4/5/6/7/8/9')).toBe('1/2/3/4/5/6/7/8');
    expect(normalizeFolderName('X:ads. ')).toBe('X_ads_');
    for (const bad of ['NUL.txt', 'con', 'LPT¹.mp3', 'COM1 .ogg', '..', 'a\0b', 'conout$']) {
      expect(normalizeFolderName(bad)).not.toBe(bad);
    }
  });

  it('reserva pastas primeiro, compara em NFC e sem caixa, deduplica pelo primeiro file', () => {
    const p = sample();
    p.folders = ['Café.png'];
    for (const a of p.assets) delete a.folder;
    p.assets[1]!.name = 'CAFE\u0301.PNG';
    p.assets.push({ ...p.assets[0]!, name: 'Outra', folder: 'Outra' });
    expect([...assetPaths(p).values()]).toEqual(['Café (2).png', 'CAFÉ (3).png', 'Café (4).png']);
  });

  it('preserva extensão e desempate no limite em UTF-16', () => {
    const p = sample();
    for (const a of p.assets) {
      a.folder = ('a'.repeat(79) + '/').repeat(7);
      a.name = '💡'.repeat(100);
      a.file = a.file.replace('.png', '.webm');
    }
    const paths = [...assetPaths(p).values()];
    expect(new Set(paths).size).toBe(3);
    for (const path of paths) {
      expect(path.length).toBeLessThanOrEqual(180);
      expect(path.split('/').every(s => s.length <= 80)).toBe(true);
      expect(path.endsWith('.webm')).toBe(true);
      expect(decodeURIComponent(encodeURIComponent(path))).toBe(path);
    }
  });
});
