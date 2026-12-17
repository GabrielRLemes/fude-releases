import { createEmptyProject } from '../src/core/demo';
import { vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSafeProjects, isTrustedWrite } from './fsSafe';
import { openPackage } from './projectPackage';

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
    expect(JSON.parse(fs.readFileSync(path.join(root, 'demo', 'projeto.json.bak'), 'utf8'))).toEqual(project);
    expect(s.list()).toMatchObject([{ name: 'demo', ref }]);
  });

  it('falha de escrita preserva o JSON anterior', () => {
    const s = createSafeProjects(root);
    const ref = s.create('demo', project);
    expect(() => s.writeProject(ref, '{nao é json')).toThrow();
    expect(() => s.writeProject(ref, JSON.stringify({ formatVersion: 2 }))).toThrow();
    const rename = fs.renameSync;
    const mock = vi.spyOn(fs, 'renameSync').mockImplementation((a, b) => {
      if (String(b).endsWith('projeto.json')) throw new Error('falha de rename');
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
    const work = path.join(dir, 'projeto.json');
    const { ref, legacy: wasLegacy } = s.list()[0]!;
    expect(wasLegacy).toBe(true);
    expect(s.load(ref)).toEqual({ project: old, migrated: true });
    expect(fs.readFileSync(work)).toEqual(fs.readFileSync(legacy));
    expect(fs.existsSync(feng)).toBe(false);
    expect(fs.readFileSync(s.assetPath(ref, file).path, 'utf8')).toBe('png');
    const edited = { ...old, meta: { ...old.meta, title: 'Depois' } };
    s.writeProject(ref, JSON.stringify(edited));
    const again = createSafeProjects(root);
    expect(again.load(ref)).toEqual({ project: edited });
    expect(again.list()).toMatchObject([{ ref, title: 'Depois', legacy: false }]);
    fs.writeFileSync(work, '{');
    expect(again.load(ref)).toEqual({ corrupt: true, hasBak: true, hasLegacy: true, hasPackage: false });
    expect(() => again.writeProject(ref, PROJECT)).toThrow();
    expect(fs.readFileSync(work, 'utf8')).toBe('{');
    expect(again.recover(ref, 'bak')).toEqual(old);
    expect(fs.readdirSync(dir).some(f => f.endsWith('.corrupt'))).toBe(true);
    fs.writeFileSync(work, '{"formatVersion":1}');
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
    expect(s.load(ref)).toEqual({ corrupt: true, hasBak: false, hasLegacy: true, hasPackage: false });
    expect(fs.readFileSync(file, 'utf8')).toBe('quebrado');
    fs.writeFileSync(path.join(dir, 'outro.feng'), PROJECT);
    expect(() => s.openFile(file)).toThrow(/apenas um/);
    expect(() => s.create('p', project)).toThrow();
  });

  it('registra uma ref estável por caminho externo, recusa caminhos como refs e esquece sem apagar', async () => {
    const profile = path.join(tmp, 'profile');
    const s = createSafeProjects(root, profile);
    const ref = s.create('Área 1', project, tmp);
    const file = path.join(tmp, 'Área 1', 'Área 1.feng');
    await s.flush();
    expect(s.openFile(file)).toBe(ref);
    const again = createSafeProjects(root, profile);
    expect(again.list()).toMatchObject([{ ref }]);
    expect(again.load(file)).toBeNull();
    expect(() => again.writeProject(file, PROJECT)).toThrow();
    again.forget(ref);
    expect(again.list()).toEqual([]);
    expect(fs.existsSync(file)).toBe(true);
  });

  it('oculta o recente padrão até abrir novamente, mantendo a mesma ref', async () => {
    const s = createSafeProjects(root);
    const ref = s.create('Novo', project);
    const file = path.join(s.location(ref), 'Novo.feng');
    await s.flush();
    s.forget(ref);
    const again = createSafeProjects(root);
    expect(again.list()).toEqual([]);
    expect(again.load(ref)).toBeNull();
    expect(again.openFile(file)).toBe(ref);
    expect(again.list()).toMatchObject([{ ref }]);
  });

  it('duplica com ID novo, importa em pasta nova e mantém apenas assets referenciados', async () => {
    const s = createSafeProjects(root);
    const ref = s.create('Café', project);
    const asset = s.writeAsset(ref, 'a.png', Buffer.from('png'));
    s.writeAsset(ref, 'b.png', Buffer.from('órfão'));
    const edited = { ...project, assets: [{ id: 'x', name: 'arte', ...asset }] };
    s.writeProject(ref, JSON.stringify(edited));
    const copy = s.duplicate(ref, 'Outra');
    expect(s.load(copy)).toMatchObject({ project: { meta: { projectId: expect.not.stringMatching(project.meta.projectId), title: 'Outra' } } });
    const out = path.join(tmp, 'Café.feng');
    expect(await s.exportPackage(ref, out)).toMatchObject({ missing: 0 });
    const imported = s.importFile(out);
    expect(s.location(imported)).toBe(path.join(root, 'Café-2'));
    expect(s.load(imported)).toEqual({ project: edited });
    expect(fs.readdirSync(path.join(s.location(imported), 'assets'))).toEqual([asset.file]);
  });

  describe('.feng completo', () => {
    const bump = (p: typeof project, title: string) => ({ ...p, meta: { ...p.meta, title, revision: p.meta.revision + 1 } });
    async function withArt(s: ReturnType<typeof createSafeProjects>, name = 'Meu jogo') {
      const p = createEmptyProject(name);
      const ref = s.create(name, p);
      const asset = s.writeAsset(ref, 'a.png', Buffer.from('png'));
      p.assets.push({ id: 'x', name: 'arte', ...asset });
      s.writeProject(ref, JSON.stringify(p));
      return { ref, p, asset, file: path.join(s.location(ref), name + '.feng') };
    }

    it('ZIP organizado e texto extraído importam por cópia, com nomes, bytes e pastas vazias', async () => {
      const s = createSafeProjects(root, path.join(tmp, 'profile'));
      const { ref, p, asset } = await withArt(s);
      const audio = s.writeAsset(ref, 'voz.wav', Buffer.from([0, 128, 255]));
      p.folders = ['Ação/Vazia', 'Sons'];
      p.assets[0]!.folder = 'Ação';
      p.assets.push({ id: 'y', name: 'voz', folder: 'Sons', ...audio }, { id: 'z', name: 'outra', ...asset });
      s.writeProject(ref, JSON.stringify(p));
      const zip = path.join(tmp, 'Jogo.zip');
      expect(await s.exportPackage(ref, zip)).toMatchObject({ missing: 0 });
      const entries = unzipSync(fs.readFileSync(zip));
      expect(Object.keys(entries)).toEqual(['Jogo.feng', 'assets/', 'assets/Ação/', 'assets/Ação/Vazia/',
        'assets/Sons/', 'assets/Ação/arte.png', 'assets/Sons/voz.wav']);
      expect(JSON.parse(Buffer.from(entries['Jogo.feng']!).toString())).toEqual(p);
      const extracted = path.join(root, 'Extraído');
      fs.mkdirSync(extracted);
      for (const [name, bytes] of Object.entries(entries)) {
        if (name.endsWith('/')) fs.mkdirSync(path.join(extracted, name));
        else fs.writeFileSync(path.join(extracted, name), bytes);
      }
      const text = path.join(extracted, 'Jogo.feng');
      expect(s.openFile(text)).toBeNull();
      expect(s.list().some(e => e.location === extracted)).toBe(false);
      for (const from of [zip, text]) {
        const copy = s.importFile(from);
        expect(s.load(copy)).toEqual({ project: p });
        expect(s.listAssets(copy).sort()).toEqual([asset.file, audio.file].sort());
        expect(fs.readFileSync(s.assetPath(copy, asset.file).path, 'utf8')).toBe('png');
        expect(fs.readFileSync(s.assetPath(copy, audio.file).path)).toEqual(Buffer.from([0, 128, 255]));
        expect(() => s.assetPath(copy, 'Sons/voz.wav')).toThrow();
      }
      expect(fs.readdirSync(extracted).sort()).toEqual(['Jogo.feng', 'assets']);
      fs.unlinkSync(path.join(extracted, 'assets', 'Sons', 'voz.wav'));
      expect(() => s.importFile(text)).toThrow(/ausente/);
      fs.rmdirSync(path.join(extracted, 'assets', 'Sons'));
      fs.symlinkSync(tmp, path.join(extracted, 'assets', 'Sons'), 'junction');
      expect(() => s.importFile(text)).toThrow(/Links/);
      expect(fs.readdirSync(root).some(n => n.startsWith('.vn-stage-'))).toBe(false);
    });

    it('projeto antigo fora da pasta padrão abre no lugar, sem virar cópia', () => {
      const s = createSafeProjects(root, path.join(tmp, 'profile'));
      const extracted = path.join(tmp, 'Antigo');
      fs.mkdirSync(path.join(extracted, 'assets'), { recursive: true });
      const file = path.join(extracted, 'Projeto.feng');
      fs.writeFileSync(file, PROJECT);
      const ref = s.openFile(file)!;
      expect(s.load(ref)).toEqual({ project });
      expect(s.location(ref)).toBe(extracted);
      expect(fs.readdirSync(root)).toEqual([]);
    });

    it('importa também o ZIP antigo com nomes sorteados e o texto ao lado dos mesmos arquivos', async () => {
      const s = createSafeProjects(root);
      const { p, asset, file } = await withArt(s);
      const zip = path.join(tmp, 'Antigo.zip');
      const json = Buffer.from(JSON.stringify(p));
      fs.writeFileSync(zip, zipSync({ 'Antigo.feng': json, ['assets/' + asset.file]: Buffer.from('png') }));
      fs.writeFileSync(file, json);
      for (const from of [zip, file]) {
        const ref = s.importFile(from);
        expect(s.load(ref)).toEqual({ project: p });
        expect(fs.readFileSync(s.assetPath(ref, asset.file).path, 'utf8')).toBe('png');
      }
    });

    it('salvar como usa o rascunho e outro ID, sem alterar nenhum byte do original', async () => {
      const s = createSafeProjects(root, path.join(tmp, 'profile'));
      const { ref, p, asset } = await withArt(s);
      await s.pack(ref);
      const dir = s.location(ref);
      const snapshot = () => fs.readdirSync(dir, { recursive: true, encoding: 'utf8' })
        .map(n => path.join(dir, n)).filter(n => fs.statSync(n).isFile()).map(n => [n, fs.readFileSync(n)]);
      const fresh = s.writeAsset(ref, 'nova.png', Buffer.from('outra'));
      fs.unlinkSync(s.assetPath(ref, asset.file).path); // a cópia recupera do .feng, sem restaurar na origem
      const before = snapshot();
      const draft = structuredClone(p);
      draft.folders = ['Nova'];
      draft.assets.push({ id: 'nova', name: 'Imagem', folder: 'Nova', ...fresh });
      const target = path.join(tmp, 'Cópia.feng');
      const next = await s.saveAs(ref, draft, '{}', target);
      expect(next).not.toBe(ref);
      expect(s.location(next)).toBe(path.join(tmp, 'Cópia'));
      const file = path.join(s.location(next), 'Cópia.feng');
      expect(s.openFile(file)).toBe(next);
      const pkg = openPackage(file);
      try {
        expect(pkg.editor).toBe('{}');
        expect(pkg.project.meta.projectId).not.toEqual(draft.meta.projectId);
        expect(pkg.project).toEqual({ ...draft, meta: { ...draft.meta, title: 'Cópia', projectId: pkg.project.meta.projectId } });
        expect(s.load(next)).toEqual({ project: pkg.project });
        expect(pkg.readAsset(asset.file).toString()).toBe('png');
        expect(pkg.readAsset(fresh.file).toString()).toBe('outra');
      } finally {
        pkg.close();
      }
      expect(snapshot()).toEqual(before);
      expect(s.load(ref)).toEqual({ project: p });
      expect(draft.meta).toEqual(p.meta);
      await expect(s.saveAs(ref, draft, undefined, target)).rejects.toThrow(/já existe/);
      await expect(s.saveAs(ref, draft, undefined, path.join(dir, 'assets', 'x.feng'))).rejects.toThrow(/fora/);
      await expect(s.saveAs(ref, draft, undefined, path.join(tmp, 'a'.repeat(150) + '.feng'))).rejects.toThrow(/longo/);
    });

    it('arquivo perdido não impede Salvar como, mas o ZIP organizado avisa e não substitui o anterior', async () => {
      const s = createSafeProjects(root);
      const { ref, p, asset } = await withArt(s);
      fs.unlinkSync(s.assetPath(ref, asset.file).path);
      const zip = path.join(tmp, 'Projeto.zip');
      fs.writeFileSync(zip, 'anterior');
      const other = (await s.saveAs(ref, p, undefined, path.join(root, 'Outra.feng')))!;
      expect(s.load(other)).toMatchObject({ project: { assets: p.assets } });
      await expect(s.exportPackage(ref, zip)).rejects.toThrow(/ausentes/);
      expect(fs.readFileSync(zip, 'utf8')).toBe('anterior');
      expect(fs.readdirSync(root).filter(n => n.startsWith('.vn-stage-'))).toEqual([]);
      expect(s.load(ref)).toEqual({ project: p });
    });

    it('refaz só quando algo mudou: projeto, arrumação ou arquivo que voltou', async () => {
      const s = createSafeProjects(root);
      const { ref, p, asset, file } = await withArt(s);
      expect(s.pending).toBe(true);
      expect(await s.flush()).toEqual([]);
      expect(s.pending).toBe(false);
      const ident = () => openPackage(file);
      const first = ident();
      first.close();
      expect(first.project).toEqual(p);
      expect(first.assets).toEqual([asset.file]);
      const before = fs.statSync(file).mtimeMs;
      await s.pack(ref);
      expect(fs.statSync(file).mtimeMs).toBe(before);
      await s.pack(ref, '{"v":1}');
      let now = ident();
      now.close();
      expect(now.editor).toBe('{"v":1}');
      const art = path.join(s.location(ref), 'assets', asset.file);
      fs.renameSync(art, art + 'x');
      await s.pack(ref);
      expect(fs.readFileSync(art, 'utf8')).toBe('png'); // a única cópia estava no .feng
      fs.rmSync(art);
      fs.rmSync(file);
      expect(await s.exportPackage(ref, path.join(tmp, 'x.feng'))).toMatchObject({ missing: 1 });
      fs.renameSync(art + 'x', art);
      await s.pack(ref);
      now = ident();
      now.close();
      expect(now.manifest!.missing).toEqual([]);
      expect(now.editor).toBe('{"v":1}');
    });

    it('converte o .feng de texto sem perder nada e aceita queda no meio', async () => {
      const dir = path.join(root, 'velho');
      const file = path.join(dir, 'velho.feng');
      fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
      fs.writeFileSync(file, PROJECT);
      let s = createSafeProjects(root);
      const { ref } = s.list()[0]!;
      expect(s.load(ref)).toEqual({ project });
      expect(fs.readFileSync(file, 'utf8')).toBe(PROJECT);
      fs.rmSync(path.join(dir, '.fude-estado.json')); // caiu entre projeto.json e o estado
      const edited = bump(project, 'Editado');
      s = createSafeProjects(root);
      expect(s.load(ref)).toEqual({ project });
      s.writeProject(ref, JSON.stringify(edited));
      expect(s.load(ref)).toEqual({ project: edited });
      expect(await s.flush()).toEqual([]);
      const pkg = openPackage(file);
      pkg.close();
      expect(pkg.project).toEqual(edited);
      expect(createSafeProjects(root).load(ref)).toEqual({ project: edited });
    });

    it('pasta copiada para outro computador abre sem perguntas', async () => {
      const s = createSafeProjects(root);
      const { p, file, ref } = await withArt(s);
      await s.flush();
      s.writeProject(ref, JSON.stringify(bump(p, 'Depois'))); // .feng atrasado por uma queda
      const other = path.join(tmp, 'outro');
      fs.cpSync(path.dirname(file), path.join(other, 'Meu jogo'), { recursive: true });
      const b = createSafeProjects(other);
      expect(b.load(b.list()[0]!.ref)).toMatchObject({ project: { meta: { title: 'Depois' } } });
      // só o .feng, sem mais nada, dentro de uma pasta
      const lone = path.join(tmp, 'terceiro');
      fs.mkdirSync(path.join(lone, 'Meu jogo'), { recursive: true });
      fs.copyFileSync(file, path.join(lone, 'Meu jogo', 'Meu jogo.feng'));
      const c = createSafeProjects(lone);
      const entry = c.list()[0]!;
      expect(entry.title).toBe('Meu jogo');
      expect(c.load(entry.ref)).toMatchObject({ project: p });
      expect(fs.readFileSync(c.assetPath(entry.ref, p.assets[0]!.file).path, 'utf8')).toBe('png');
    });

    it('arquivo avulso é importado sem tocar na origem, mesmo ao lado de outro projeto', async () => {
      const a = createSafeProjects(path.join(tmp, 'a'));
      const { ref, p } = await withArt(a);
      const s = createSafeProjects(root);
      const mine = await withArt(s, 'Outro');
      await s.flush();
      const file = path.join(s.location(mine.ref), 'Meu jogo (1).feng');
      await a.exportPackage(ref, file, '{"v":1}');
      const bytes = fs.readFileSync(file);
      expect(s.openFile(file)).toBeNull();
      expect(s.twin(file)).toBeNull();
      const got = s.importFile(file);
      expect(s.location(got)).toBe(path.join(root, 'Meu jogo'));
      expect(s.load(got)).toEqual({ project: p, editor: '{"v":1}' });
      expect(s.load(got)).toEqual({ project: p }); // a arrumação é oferecida uma vez só
      expect(fs.readFileSync(file)).toEqual(bytes);
      expect(s.load(mine.ref)).toEqual({ project: mine.p });
      expect(s.twin(file)).toMatchObject({ ref: got, title: 'Meu jogo' });
      const both = s.importFile(file, true);
      expect(s.load(both)).toMatchObject({ project: { meta: { title: 'Meu jogo', projectId: expect.not.stringMatching(p.meta.projectId) } } });
    });

    it('atualizar guarda a pasta anterior inteira e a ref antiga vai com ela', async () => {
      const s = createSafeProjects(root);
      const { ref, p, file } = await withArt(s);
      const out = path.join(tmp, 'novo.feng');
      s.writeProject(ref, JSON.stringify(bump(p, 'Do outro PC')));
      await s.exportPackage(ref, out);
      const mine = bump(p, 'Minha');
      s.writeProject(ref, JSON.stringify(mine));
      const next = await s.replaceWith(ref, out);
      expect(next).not.toBe(ref);
      expect(s.location(next)).toBe(path.dirname(file));
      expect(s.load(next)).toMatchObject({ project: { meta: { title: 'Do outro PC' } } });
      expect(s.location(ref)).toMatch(/Meu jogo \(anterior /);
      expect(s.load(ref)).toEqual({ project: mine });
      s.writeProject(ref, JSON.stringify(bump(mine, 'Anterior mexida')));
      expect(s.twin(out)!.ref).toBe(next);
      const broken = path.join(tmp, 'quebrado.feng');
      fs.writeFileSync(broken, fs.readFileSync(out).fill(0, 200, 260));
      await expect(s.replaceWith(next, broken)).rejects.toThrow();
      expect(s.load(next)).toMatchObject({ project: { meta: { title: 'Do outro PC' } } });
      expect(fs.readdirSync(root).some(f => f.startsWith('.vn-stage-'))).toBe(false);
    });

    it.each(['mine', 'file'] as const)('.feng trocado por fora nunca é sobrescrito; escolha %s guarda as duas', async (keep) => {
      const s = createSafeProjects(root);
      const { ref, p, file } = await withArt(s);
      const out = path.join(tmp, 'novo.feng');
      s.writeProject(ref, JSON.stringify(bump(p, 'De fora')));
      await s.exportPackage(ref, out);
      const mine = bump(p, 'Minha');
      s.writeProject(ref, JSON.stringify(mine));
      await s.flush();
      fs.copyFileSync(out, file);
      const bytes = fs.readFileSync(file);
      s.writeProject(ref, JSON.stringify(bump(mine, 'Minha 2')));
      expect(await s.flush()).toEqual([expect.stringMatching(/trocado por fora/)]);
      expect(fs.readFileSync(file)).toEqual(bytes);
      expect(s.load(ref)).toMatchObject({ conflict: true, mine: { revision: 3 }, file: { revision: 2 } });
      const opened = await s.resolve(ref, keep);
      expect(s.load(opened)).toMatchObject({ project: { meta: { title: keep === 'mine' ? 'Minha 2' : 'De fora' } } });
      expect(await s.flush()).toEqual([]);
      const titles = s.list().map(e => e.title).sort();
      expect(titles).toEqual(['De fora', 'Minha 2']);
      for (const e of s.list()) expect(s.load(e.ref)).toHaveProperty('project');
    });

    it('troca do .feng durante a gravação também é respeitada', async () => {
      const s = createSafeProjects(root);
      const { ref, p, file } = await withArt(s);
      const out = path.join(tmp, 'novo.feng');
      s.writeProject(ref, JSON.stringify(bump(p, 'De fora')));
      await s.exportPackage(ref, out);
      s.writeProject(ref, JSON.stringify(bump(p, 'Minha')));
      await s.flush();
      s.writeProject(ref, JSON.stringify(bump(p, 'Minha 2')));
      const open = fs.promises.open;
      const mock = vi.spyOn(fs.promises, 'open').mockImplementation(async (...args) => {
        fs.copyFileSync(out, file);
        return open(...args);
      });
      try {
        await expect(s.pack(ref)).rejects.toThrow(/trocado por fora/);
      } finally {
        mock.mockRestore();
      }
      expect(fs.readFileSync(file)).toEqual(fs.readFileSync(out));
      expect(fs.readdirSync(path.dirname(file)).some(f => f.endsWith('.tmp'))).toBe(false);
    });

    it('.feng parcial que chega durante a gravação não é apagado', async () => {
      const s = createSafeProjects(root);
      const { ref, p, file } = await withArt(s);
      await s.flush();
      s.writeProject(ref, JSON.stringify(bump(p, 'Depois')));
      const open = fs.promises.open;
      const mock = vi.spyOn(fs.promises, 'open').mockImplementation(async (...args) => {
        fs.writeFileSync(file, 'PK parcial');
        return open(...args);
      });
      try {
        await expect(s.pack(ref)).rejects.toThrow(/trocado por fora/);
      } finally {
        mock.mockRestore();
      }
      expect(fs.readFileSync(file, 'utf8')).toBe('PK parcial');
      expect(await s.flush()).toEqual([]);
      const kept = fs.readdirSync(path.dirname(file)).find(f => f.endsWith('.corrupt'))!;
      expect(fs.readFileSync(path.join(path.dirname(file), kept), 'utf8')).toBe('PK parcial');
    });

    it('sair durante uma gravação espera ela terminar e pega o que veio depois', async () => {
      const s = createSafeProjects(root);
      const { ref, p, file } = await withArt(s);
      const running = s.pack(ref);
      const last = bump(p, 'Último');
      s.writeProject(ref, JSON.stringify(last));
      expect(s.pending).toBe(true);
      expect(await s.flush()).toEqual([]);
      await running;
      expect(s.pending).toBe(false);
      const pkg = openPackage(file);
      pkg.close();
      expect(pkg.project).toEqual(last);
    });

    it('.feng de texto em Downloads vira projeto na pasta padrão e Downloads nunca é renomeada', async () => {
      const s = createSafeProjects(root, path.join(tmp, 'profile'));
      const downloads = path.join(tmp, 'Downloads');
      fs.mkdirSync(downloads);
      fs.writeFileSync(path.join(downloads, 'foto.jpg'), 'x');
      const file = path.join(downloads, 'Antigo.feng');
      fs.writeFileSync(file, PROJECT);
      expect(s.openFile(file)).toBeNull();
      const ref = s.importFile(file);
      expect(s.load(ref)).toEqual({ project });
      expect(fs.readdirSync(downloads).sort()).toEqual(['Antigo.feng', 'foto.jpg']);
      // projeto que já morava numa pasta com outras coisas
      const mixed = s.create('Misto', bump(project, 'Misto'), tmp);
      fs.writeFileSync(path.join(s.location(mixed), 'planilha.xlsx'), 'x');
      const next = await s.replaceWith(mixed, file);
      expect(s.location(next)).toBe(path.join(root, 'Antigo-2'));
      expect(fs.existsSync(path.join(tmp, 'Misto', 'planilha.xlsx'))).toBe(true);
      expect(s.load(mixed)).toMatchObject({ project: { meta: { title: 'Misto' } } });
      // conflito nessa pasta: escolher o arquivo não pode perguntar de novo depois
      await s.flush();
      fs.copyFileSync(file, path.join(s.location(mixed), 'Misto.feng'));
      expect(s.load(mixed)).toHaveProperty('conflict');
      const other = await s.resolve(mixed, 'file');
      expect(s.load(other)).toMatchObject({ project: { meta: { title: 'Café' } } });
      expect(s.load(mixed)).toMatchObject({ project: { meta: { title: 'Misto' } } });
    });

    it('disco cheio ao recuperar um asset não deixa pedaço nem refaz o .feng', async () => {
      const s = createSafeProjects(root);
      const { ref, asset, file } = await withArt(s);
      await s.flush();
      const bytes = fs.readFileSync(file);
      const art = path.join(s.location(ref), 'assets', asset.file);
      fs.rmSync(art);
      const mock = vi.spyOn(fs, 'fsyncSync').mockImplementation(() => { throw new Error('ENOSPC'); });
      try {
        await expect(s.pack(ref)).rejects.toThrow(/ENOSPC/);
      } finally {
        mock.mockRestore();
      }
      expect(fs.readdirSync(path.dirname(art))).toEqual([]);
      expect(fs.readFileSync(file)).toEqual(bytes);
      await s.pack(ref);
      expect(fs.readFileSync(art, 'utf8')).toBe('png');
    });

    it('recupera projeto.json danificado a partir do .feng completo', async () => {
      const s = createSafeProjects(root);
      const { ref, p, file } = await withArt(s);
      await s.flush();
      fs.writeFileSync(path.join(path.dirname(file), 'projeto.json'), '{');
      expect(s.load(ref)).toEqual({ corrupt: true, hasBak: true, hasLegacy: false, hasPackage: true });
      expect(s.recover(ref, 'package')).toEqual(p);
      expect(s.load(ref)).toEqual({ project: p });
    });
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
