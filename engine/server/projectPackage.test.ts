import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { unzipSync, zipSync, type Zippable } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEmptyProject } from '../src/core/demo';
import { openPackage, writePackage } from './projectPackage';

let dir: string;
let file: string;
const png = 'a'.repeat(24) + '.png';
const json = Buffer.from(JSON.stringify(createEmptyProject()));
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vn-zip-'));
  file = path.join(dir, 'pacote.feng');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function readPackage(from: string) {
  const pkg = openPackage(from);
  try {
    return { name: pkg.name, project: pkg.project, assets: new Map(pkg.assets.map(f => [f, pkg.readAsset(f)])), manifest: pkg.manifest };
  } finally {
    pkg.close();
  }
}
const write = (project: ReturnType<typeof createEmptyProject>, assetPath: (f: string) => string, editor?: string) =>
  writePackage(file, { json: JSON.stringify(project), project, editor, engine: '0.26.0', assetPath });

function read(entries: Zippable, mutate?: (bytes: Buffer, central: number) => void) {
  const bytes = Buffer.from(zipSync(entries));
  mutate?.(bytes, bytes.readUInt32LE(bytes.length - 6));
  fs.writeFileSync(file, bytes);
  return readPackage(file);
}

describe('Pacote .feng', () => {
  it('exporta apenas os arquivos do catálogo, sem duplicar referências, e reimporta sem perda', async () => {
    const project = createEmptyProject('Café');
    for (const id of ['1', '2']) project.assets.push({ id, name: id, file: png, kind: 'image' });
    fs.writeFileSync(path.join(dir, png), 'imagem');
    fs.writeFileSync(path.join(dir, 'b'.repeat(24) + '.png'), 'órfão');
    await write(project, name => path.join(dir, name), '{}');
    expect(Object.keys(unzipSync(fs.readFileSync(file)))).toEqual(['feng.json', 'projeto.json', 'editor.json', 'assets/' + png]);
    expect(readPackage(file)).toMatchObject({ project, assets: new Map([[png, Buffer.from('imagem')]]), manifest: { version: 2, missing: [], engine: '0.26.0' } });
    await write(project, () => path.join(dir, 'ausente'));
    expect(readPackage(file)).toMatchObject({ project, manifest: { missing: [png] } });
    await expect(writePackage(file, { json: '{}', project, engine: '', assetPath: () => '' })).rejects.toThrow();
    expect(readPackage(file).project).toEqual(project);
    expect(fs.readdirSync(dir).some(f => f.endsWith('.tmp'))).toBe(false);
  });

  it('abre o .zip das versões antigas e recusa formato futuro, conteúdo trocado e mistura', async () => {
    expect(read({ 'Meu Café.feng': json })).toMatchObject({ name: 'Meu Café', manifest: null });
    const project = createEmptyProject('Café');
    await write(project, () => '', '{}');
    const parts = unzipSync(fs.readFileSync(file)) as Record<string, Uint8Array>;
    const manifest = JSON.parse(Buffer.from(parts['feng.json']!).toString());
    const as = (m: object) => Buffer.from(JSON.stringify({ ...manifest, ...m }));
    expect(read(parts).project).toEqual(project);
    expect(() => read({ ...parts, 'feng.json': as({ version: 3 }) })).toThrow(/versão mais nova/);
    expect(() => read({ ...parts, 'editor.json': Buffer.from('{"v":1}') })).toThrow(/corrompido/);
    expect(() => read({ ...parts, 'projeto.json': json })).toThrow(/corrompido/);
    expect(() => read({ ...parts, 'feng.json': as({ missing: [png] }) })).toThrow();
    expect(() => read({ ...parts, 'x.feng': json })).toThrow();
  });

  it.each(['../x.feng', '..\\x.feng', '/x.feng', 'C:/x.feng', '\\\\srv\\x.feng', 'con.feng', 'NUL.txt.feng',
    'LPT¹.feng', 'com1 .feng', 'x:ads.feng', 'assets/../x.feng', 'assets/' + png + ':ads'])('recusa %s', name => {
    expect(() => read({ [name]: json })).toThrow();
  });

  it('recusa links Unix, reparse points e colisões de caixa', () => {
    for (const attrs of [0xa1ff0000, 0x400]) {
      expect(() => read({ 'x.feng': [json, { attrs }] })).toThrow(/Links/);
    }
    expect(() => read({ 'A.feng': json, 'a.feng': json })).toThrow(/duplicada/);
  });

  it('só aceita diretórios previstos, vazios e sem links, e proíbe misturar layouts', () => {
    const project = createEmptyProject();
    project.folders = ['Arte/Vazia'];
    project.assets.push({ id: 'a', name: 'A', file: png, kind: 'image', folder: 'Arte' });
    const entries = { 'x.feng': Buffer.from(JSON.stringify(project)), 'assets/Arte/A.png': Buffer.from('a') };
    const empty: Zippable = { 'assets/Arte/Vazia/': [Buffer.alloc(0), { level: 0, attrs: 0x10 }] };
    expect(read({ ...entries, ...empty }).assets.get(png)?.toString()).toBe('a');
    expect(read({ ...entries, 'assets/Arte/': Buffer.alloc(0) }).assets.get(png)?.toString()).toBe('a');
    for (const name of ['assets/Outra/', 'assets/../', 'assets/CON.txt/', 'assets/A:ads/', 'assets/Arte. /', 'assets//']) {
      expect(() => read({ ...entries, [name]: [Buffer.alloc(0), { level: 0 }] })).toThrow();
    }
    expect(() => read({ ...entries, 'assets/Arte/': Buffer.from('x') })).toThrow(/Pasta/);
    expect(() => read({ ...entries, 'assets/Arte/': [Buffer.alloc(0), { level: 0, attrs: 0xa1ff0000 }] })).toThrow(/Links/);
    expect(() => read({ ...entries, 'assets/Arte/a.png': Buffer.from('b') })).toThrow(/duplicada/);
    expect(() => read({ ...entries, ['assets/' + png]: Buffer.from('a') })).toThrow(/extras/);
  });

  it('limita entradas, tamanho anunciado e saída real do deflate', () => {
    expect(() => read({ 'x.feng': json }, b => b.writeUInt16LE(20001, b.length - 12))).toThrow(/Quantidade/);
    expect(() => read({ 'x.feng': json }, (b, c) => {
      b.writeUInt32LE(21 * 1024 * 1024, 22);
      b.writeUInt32LE(21 * 1024 * 1024, c + 24);
    })).toThrow(/grande/);
    expect(() => read({ 'x.feng': Buffer.alloc(1024 * 1024) }, (b, c) => {
      b.writeUInt32LE(10, 22);
      b.writeUInt32LE(10, c + 24);
    })).toThrow(expect.objectContaining({ code: 'ERR_BUFFER_TOO_LARGE' }));
  });

  it('confere CRC e rejeita cabeçalho local divergente', () => {
    expect(() => read({ 'x.feng': [json, { level: 0 }] }, b => { b[36] = 0; })).toThrow(/corrompido/);
    expect(() => read({ 'x.feng': json }, b => { b[30] = 47; })).toThrow();
  });

  it('exige um projeto compatível e conjunto exato de assets', () => {
    expect(() => read({ 'x.feng': json, 'y.feng': json })).toThrow();
    expect(() => read({ 'x.feng': Buffer.from('{"formatVersion":2,"assets":[]}') })).toThrow();
    expect(() => read({ 'x.feng': json, ['assets/' + png]: Buffer.from('a') })).toThrow(/extras/);
    const project = createEmptyProject();
    project.assets.push({ id: 'id', name: 'foto', file: png, kind: 'image' });
    expect(() => read({ 'x.feng': Buffer.from(JSON.stringify(project)) })).toThrow(/ausentes/);
  });
});
