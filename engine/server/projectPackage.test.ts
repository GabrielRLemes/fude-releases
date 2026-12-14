import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { unzipSync, zipSync, type Zippable } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEmptyProject } from '../src/core/demo';
import { readPackage, writePackage } from './projectPackage';

let dir: string;
let file: string;
const png = 'a'.repeat(24) + '.png';
const json = Buffer.from(JSON.stringify(createEmptyProject()));
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vn-zip-'));
  file = path.join(dir, 'pacote.zip');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function read(entries: Zippable, mutate?: (bytes: Buffer, central: number) => void) {
  const bytes = Buffer.from(zipSync(entries));
  mutate?.(bytes, bytes.readUInt32LE(bytes.length - 6));
  fs.writeFileSync(file, bytes);
  return readPackage(file);
}

describe('Pacote .feng', () => {
  it('exporta apenas os arquivos do catálogo, sem duplicar referências, e reimporta sem perda', () => {
    const project = createEmptyProject('Café');
    for (const id of ['1', '2']) project.assets.push({ id, name: id, file: png, kind: 'image' });
    fs.writeFileSync(path.join(dir, png), 'imagem');
    fs.writeFileSync(path.join(dir, 'b'.repeat(24) + '.png'), 'órfão');
    writePackage(file, 'Meu Café', project, name => path.join(dir, name));
    expect(Object.keys(unzipSync(fs.readFileSync(file)))).toEqual(['Meu Café.feng', 'assets/' + png]);
    expect(readPackage(file)).toEqual({ name: 'Meu Café', project, assets: new Map([[png, Buffer.from('imagem')]]) });
    expect(() => writePackage(file, 'Café', project, () => path.join(dir, 'ausente'))).toThrow();
    expect(readPackage(file).project).toEqual(project);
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

  it('limita entradas, tamanho anunciado e saída real do deflate', () => {
    expect(() => read({ 'x.feng': json }, b => b.writeUInt16LE(4097, b.length - 12))).toThrow(/Quantidade/);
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
    expect(() => read({ 'x.feng': [json, { level: 0 }] }, b => { b[36] = 0; })).toThrow(/corrompida/);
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
