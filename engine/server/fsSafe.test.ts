import { createEmptyProject } from '../src/core/demo';
import { vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSafeProjects, isTrustedWrite } from './fsSafe';

let tmp: string;
let root: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vn-fs-'));
  root = path.join(tmp, 'projects');
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

const project = createEmptyProject('Café');
const PROJECT = JSON.stringify(project);

describe('fsSafe (R1.10/R2.3)', () => {
  it('grava e lê projeto, mantendo .bak do anterior', () => {
    const s = createSafeProjects(root);
    const ref = s.create('demo', project);
    const next = { ...project, meta: { ...project.meta, revision: 2 } };
    s.writeProject(ref, JSON.stringify(next));
    expect(s.load(ref)).toEqual({ project: next });
    expect(JSON.parse(fs.readFileSync(path.join(root, 'demo', 'demo.feng.bak'), 'utf8'))).toEqual(project);
    expect(s.list()).toMatchObject([{ name: 'demo', ref }]);
  });

  it('falha de escrita preserva o JSON anterior', () => {
    const s = createSafeProjects(root);
    const ref = s.create('demo', project);
    expect(() => s.writeProject(ref, '{nao é json')).toThrow();
    expect(() => s.writeProject(ref, JSON.stringify({ formatVersion: 2 }))).toThrow();
    const rename = fs.renameSync;
    const mock = vi.spyOn(fs, 'renameSync').mockImplementation((a, b) => {
      if (String(b).endsWith('.feng')) throw new Error('falha de rename');
      rename(a, b);
    });
    try {
      expect(() => s.writeProject(ref, PROJECT)).toThrow(/rename/);
    } finally {
      mock.mockRestore();
    }
    expect(s.load(ref)).toEqual({ project });
    expect(fs.readdirSync(s.location(ref)).some(f => f.endsWith('.tmp'))).toBe(false);
  });

  it('recusa nomes inválidos e path traversal', () => {
    const s = createSafeProjects(root);
    for (const bad of ['..', '../x', 'a/b', 'C:\\x', 'CON', 'NUL.txt', 'x:ads', '', 'a'.repeat(181), 'con\0']) {
      expect(() => s.create(bad, project)).toThrow();
    }
    const ref = s.create('demo', project);
    expect(() => s.assetPath(ref, '../project.json')).toThrow();
    expect(() => s.assetPath(ref, '..\\..\\x.png')).toThrow();
  });

  it('recusa junction/symlink no projeto e na pasta de assets', () => {
    const s = createSafeProjects(root);
    const outside = path.join(tmp, 'fora');
    fs.mkdirSync(outside);
    const linkedRoot = path.join(tmp, 'linked-root');
    fs.symlinkSync(outside, linkedRoot, 'junction');
    expect(() => createSafeProjects(linkedRoot)).toThrow(/Links/);
    fs.symlinkSync(outside, path.join(root, 'link'), 'junction');
    expect(() => s.create('link', project)).toThrow(/Links|fora/);
    expect(fs.readdirSync(outside)).toEqual([]);

    const ref = s.create('demo', project);
    fs.rmdirSync(path.join(root, 'demo', 'assets'));
    fs.symlinkSync(outside, path.join(root, 'demo', 'assets'), 'junction');
    expect(() => s.writeAsset(ref, 'a.png', Buffer.from('x'))).toThrow(/Links/);
    expect(fs.readdirSync(outside)).toEqual([]);
  });

  it('junction para projeto irmão também é recusada', () => {
    const s = createSafeProjects(root);
    s.create('a', project);
    fs.symlinkSync(path.join(root, 'a'), path.join(root, 'b'), 'junction');
    expect(() => s.openFile(path.join(root, 'b', 'a.feng'))).toThrow();
  });

  it('assets: nome gerado, extensão permitida, tamanho limitado', () => {
    const s = createSafeProjects(root);
    const ref = s.create('demo', project);
    const a = s.writeAsset(ref, 'Foto Minha.PNG', Buffer.from([1, 2, 3]));
    expect(a.file).toMatch(/^[a-f0-9]{24}\.png$/);
    expect(a.kind).toBe('image');
    expect(s.assetPath(ref, a.file).mime).toBe('image/png');
    expect(() => s.writeAsset(ref, 'virus.exe', Buffer.from('x'))).toThrow(/Extensão/);
    expect(() => s.writeAsset(ref, 'x.html', Buffer.from('x'))).toThrow(/Extensão/);
    expect(() => s.writeAsset(ref, 'x.constructor', Buffer.from('x'))).toThrow(/Extensão/);
  });

  it('migra em cópia verificada, mantém id e assets e nunca volta ao legado silenciosamente', () => {
    const s = createSafeProjects(root);
    const dir = path.join(root, 'Meu café');
    fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
    const file = 'a'.repeat(24) + '.png';
    const old = { ...project, assets: [{ id: 'a', name: 'arte', kind: 'image', file }] };
    const legacy = path.join(dir, 'project.json');
    const feng = path.join(dir, 'Meu café.feng');
    fs.writeFileSync(legacy, JSON.stringify(old));
    fs.writeFileSync(path.join(dir, 'assets', file), 'png');
    const { ref, legacy: wasLegacy } = s.list()[0]!;
    expect(wasLegacy).toBe(true);
    expect(s.load(ref)).toEqual({ project: old, migrated: true });
    expect(fs.readFileSync(feng)).toEqual(fs.readFileSync(legacy));
    expect(fs.readFileSync(s.assetPath(ref, file).path, 'utf8')).toBe('png');
    const edited = { ...old, meta: { ...old.meta, title: 'Depois' } };
    s.writeProject(ref, JSON.stringify(edited));
    const again = createSafeProjects(root);
    expect(again.load(ref)).toEqual({ project: edited });
    expect(again.list()).toMatchObject([{ ref, title: 'Depois', legacy: false }]);
    fs.writeFileSync(feng, '{');
    expect(again.load(ref)).toEqual({ corrupt: true, hasBak: true, hasLegacy: true });
    expect(() => again.writeProject(ref, PROJECT)).toThrow();
    expect(fs.readFileSync(feng, 'utf8')).toBe('{');
    expect(again.recover(ref, 'bak')).toEqual(old);
    expect(fs.readdirSync(dir).some(f => f.endsWith('.corrupt'))).toBe(true);
    fs.writeFileSync(feng, '{"formatVersion":1}');
    expect(again.recover(ref, 'legacy')).toEqual(old);
    expect(fs.readFileSync(legacy, 'utf8')).toBe(JSON.stringify(old));
    expect(again.load(ref)).toEqual({ project: old });
  });

  it('não substitui .feng criado entre a lista e a migração nem aceita dois ativos', () => {
    const s = createSafeProjects(root);
    const dir = path.join(root, 'p');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'project.json'), PROJECT);
    const { ref } = s.list()[0]!;
    const file = path.join(dir, 'p.feng');
    fs.writeFileSync(file, 'quebrado');
    expect(s.load(ref)).toEqual({ corrupt: true, hasBak: false, hasLegacy: true });
    expect(fs.readFileSync(file, 'utf8')).toBe('quebrado');
    fs.writeFileSync(path.join(dir, 'outro.feng'), PROJECT);
    expect(() => s.openFile(file)).toThrow(/apenas um/);
    expect(() => s.create('p', project)).toThrow();
  });

  it('registra uma ref estável por caminho externo, recusa caminhos como refs e esquece sem apagar', () => {
    const profile = path.join(tmp, 'profile');
    const s = createSafeProjects(root, profile);
    const ref = s.create('Área 1', project, tmp);
    const file = path.join(tmp, 'Área 1', 'Área 1.feng');
    expect(s.openFile(file)).toBe(ref);
    const again = createSafeProjects(root, profile);
    expect(again.list()).toMatchObject([{ ref }]);
    expect(again.load(file)).toBeNull();
    expect(() => again.writeProject(file, PROJECT)).toThrow();
    again.forget(ref);
    expect(again.list()).toEqual([]);
    expect(fs.existsSync(file)).toBe(true);
  });

  it('oculta o recente padrão até abrir novamente, mantendo a mesma ref', () => {
    const s = createSafeProjects(root);
    const ref = s.create('Novo', project);
    const file = path.join(s.location(ref), 'Novo.feng');
    s.forget(ref);
    const again = createSafeProjects(root);
    expect(again.list()).toEqual([]);
    expect(again.load(ref)).toBeNull();
    expect(again.openFile(file)).toBe(ref);
    expect(again.list()).toMatchObject([{ ref }]);
  });

  it('duplica com ID novo, importa em pasta nova e mantém apenas assets referenciados', () => {
    const s = createSafeProjects(root);
    const ref = s.create('Café', project);
    const asset = s.writeAsset(ref, 'a.png', Buffer.from('png'));
    s.writeAsset(ref, 'b.png', Buffer.from('órfão'));
    const edited = { ...project, assets: [{ id: 'x', name: 'arte', ...asset }] };
    s.writeProject(ref, JSON.stringify(edited));
    const copy = s.duplicate(ref, 'Outra');
    expect(s.load(copy)).toMatchObject({ project: { meta: { projectId: expect.not.stringMatching(project.meta.projectId), title: 'Outra' } } });
    const zip = path.join(tmp, 'p.zip');
    s.exportPackage(ref, zip);
    const imported = s.importPackage(zip);
    expect(s.location(imported)).toBe(path.join(root, 'Café-2'));
    expect(s.load(imported)).toEqual({ project: edited });
    expect(fs.readdirSync(path.join(s.location(imported), 'assets'))).toEqual([asset.file]);
  });

  it('escrita só de origem loopback com header do editor', () => {
    expect(isTrustedWrite({ host: '127.0.0.1:5173', origin: 'http://127.0.0.1:5173', 'x-vn-editor': '1' })).toBe(true);
    expect(isTrustedWrite({ host: 'localhost:5173', 'x-vn-editor': '1' })).toBe(false);
    expect(isTrustedWrite({ host: '127.0.0.1:5173', origin: 'http://evil.com', 'x-vn-editor': '1' })).toBe(false);
    expect(isTrustedWrite({ host: 'evil.com', 'x-vn-editor': '1' })).toBe(false);
    expect(isTrustedWrite({ host: '127.0.0.1:5173', origin: 'http://127.0.0.1:5173' })).toBe(false);
    expect(isTrustedWrite({ host: '127.0.0.1:5173', origin: 'null', 'x-vn-editor': '1' })).toBe(false);
  });
});
