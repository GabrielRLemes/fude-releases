import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Project } from '../src/core/types';
import { assetPaths, folderPaths } from '../src/core/assetFolders';
import type { LoadResult, ProjectEntry } from '../src/editor/projectStore';
import { contentKey, isPackage, missingAssets, openPackage, sha256, writePackage, type OpenPackage } from './projectPackage';
import {
  ASSET_EXTS, MAX_ASSET_BYTES, SafeFsError, atomic, checkAsset, checkLength, checkName, checkPath, parseProject, readValid,
} from './projectFiles';
export { MAX_ASSET_BYTES, MAX_PROJECT_BYTES, SafeFsError } from './projectFiles';

// Pasta de um projeto:
//   Nome.feng           arquivo completo, o que se copia para outro computador (refeito ao sair, trocar, Ctrl+S)
//   projeto.json, .bak  onde o autosave grava
//   assets/             imagens, sons e vídeos (nomes sorteados; o conteúdo nunca muda)
//   .fude-estado.json   o que nós pusemos no .feng, para notar quando alguém troca o arquivo por fora
const WORK = 'projeto.json';
const STATE = '.fude-estado.json';

interface Registration { ref: string; file: string; legacy: boolean; hidden?: boolean }
interface State {
  /** nome do .feng desta pasta */
  file?: string;
  /** `content` do último .feng escrito ou aceito por nós */
  packed?: string;
  /** arrumação do editor que vai no .feng */
  editor?: string | null;
  /** arrumação que veio de outro computador e ainda não foi oferecida */
  offer?: string;
  /** cópia guardada quando o projeto foi trocado pelo de um arquivo */
  archived?: boolean;
}
const same = (a: string, b: string) => path.relative(a, b) === '';
const workFile = (file: string) => path.join(path.dirname(file), WORK);
const legacyFile = (file: string) => path.join(path.dirname(file), 'project.json');
const base = (file: string) => path.parse(file).name;
const isFeng = (file: string) => path.extname(file).toLowerCase() === '.feng';
const stamp = () => {
  const d = new Date();
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}h${two(d.getMinutes())}m${two(d.getSeconds())}`;
};

/** formato antigo: só um .feng por pasta */
function active(dir: string) {
  checkPath(dir);
  const files = fs.readdirSync(dir).filter(isFeng);
  if (files.length > 1) throw new SafeFsError(409, 'Mantenha apenas um .feng por pasta.');
  if (!files[0]) return;
  checkName(base(files[0]));
  const file = path.join(dir, files[0]);
  checkPath(file);
  if (!fs.statSync(file).isFile()) throw new SafeFsError(400, 'Arquivo inválido.');
  return file;
}

function readable(file: string) {
  try {
    return readValid(file);
  } catch {
    return null;
  }
}

function readState(dir: string): State {
  const file = path.join(dir, STATE);
  checkPath(file);
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8')) as State;
    const text = (v: unknown) => typeof v === 'string' ? v : undefined;
    return { file: text(s.file), packed: text(s.packed), editor: text(s.editor), offer: text(s.offer), archived: s.archived === true };
  } catch {
    return {}; // sem estado, qualquer diferença vira pergunta em vez de substituição
  }
}
const writeState = (dir: string, patch: State) => atomic(path.join(dir, STATE), JSON.stringify({ ...readState(dir), ...patch }));

/** o que há num .feng: pacote completo ou o texto JSON das versões antigas; null = ilegível */
function inspect(file: string): { content: string; project: string; title: string; revision: number; savedAt: number } | null {
  try {
    checkPath(file);
    const modified = fs.statSync(file).mtimeMs;
    if (!isPackage(file)) {
      const { json, project } = readValid(file);
      return { content: sha256(json), project: sha256(json), title: project.meta.title, revision: project.meta.revision, savedAt: modified };
    }
    const pkg = openPackage(file);
    pkg.close();
    if (!pkg.manifest) return null;
    const { content, projectSha256, title, revision, savedAt } = pkg.manifest;
    return { content, project: projectSha256, title, revision, savedAt: Date.parse(savedAt) || modified };
  } catch {
    return null;
  }
}

/** Lê um arquivo de projeto de qualquer época, sem extrair. */
function peek(file: string) {
  checkPath(file);
  const modified = fs.statSync(file).mtimeMs;
  if (!isPackage(file)) return { ...readValid(file), name: base(file), savedAt: modified, text: true };
  const pkg = openPackage(file);
  pkg.close();
  const savedAt = pkg.manifest ? Date.parse(pkg.manifest.savedAt) || modified : modified;
  return { json: pkg.json, project: parseProject(pkg.json), name: pkg.name ?? base(file), savedAt, text: false };
}

/** A pasta é só do projeto? (Downloads e Documentos, com arquivos da pessoa, não são.) */
const OURS = /^(assets|\.fude-estado\.json|projeto\.json.*|project\.json.*|.+\.feng(\..+)?|[0-9a-f-]{36}\.tmp|desktop\.ini|thumbs\.db)$/i;
const dedicated = (dir: string) => fs.existsSync(path.join(dir, 'assets')) && fs.readdirSync(dir).every(name => OURS.test(name));

/** Detecta o layout do ZIP extraído sem passar caminhos externos ao resolvedor de assets. */
function organizedFiles(from: string, project: Project) {
  checkPath(from);
  if (!fs.existsSync(from)) return null;
  const paths = assetPaths(project);
  const present = (relative: string) => {
    const file = path.join(from, relative);
    checkPath(file);
    return fs.existsSync(file);
  };
  if ([...paths].some(([file, relative]) => file !== relative && present(relative))
    || folderPaths(project).some(present)) return paths;
  return null;
}

function copyAsset(from: string, target: string, optional = false) {
  checkPath(from);
  checkLength(target);
  const stat = fs.lstatSync(from, { throwIfNoEntry: false });
  if (!stat && optional) return;
  if (!stat?.isFile() || stat.size > MAX_ASSET_BYTES) throw new SafeFsError(400, 'Arquivo ausente ou inválido: ' + path.basename(from));
  fs.copyFileSync(from, target, fs.constants.COPYFILE_EXCL);
}

/** muda se alguém trocar ou mexer no arquivo */
function signature(file: string) {
  const st = fs.statSync(file, { throwIfNoEntry: false });
  return st ? `${st.ino}:${st.size}:${st.mtimeMs}` : '';
}

/** Grava inteiro ou não grava: disco cheio no meio não deixa um arquivo pela metade no lugar. */
function placeBytes(target: string, bytes: Buffer) {
  const tmp = path.join(path.dirname(target), randomUUID() + '.tmp');
  checkLength(target);
  checkLength(tmp);
  try {
    const fd = fs.openSync(tmp, 'wx');
    try {
      fs.writeFileSync(fd, bytes);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, target);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** Extrai para `dir`. projeto.json sai por último: sem ele, a pasta ainda não vale. */
function extract(pkg: OpenPackage, dir: string, json = pkg.json) {
  parseProject(json);
  const assets = path.join(dir, 'assets');
  checkPath(assets);
  fs.mkdirSync(assets, { recursive: true });
  for (const name of pkg.assets) {
    const target = path.join(assets, name);
    const bytes = pkg.readAsset(name);
    checkPath(target);
    if (!fs.existsSync(target)) placeBytes(target, bytes);
    else if (!fs.readFileSync(target).equals(bytes)) throw new SafeFsError(409, 'A pasta já tem outro arquivo chamado ' + name + '.');
  }
  atomic(path.join(dir, WORK), json, true);
}

export function createSafeProjects(projectsRoot: string, profile?: string, engine = 'dev') {
  const root = path.resolve(projectsRoot);
  const registry = path.resolve(profile ?? root, 'project-refs.json');
  checkPath(root);
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(path.dirname(registry), { recursive: true });
  checkPath(registry);
  const entries: Registration[] = fs.existsSync(registry) ? JSON.parse(fs.readFileSync(registry, 'utf8')) : [];
  const persist = () => atomic(registry, JSON.stringify(entries));
  /** projetos gravados depois do último .feng */
  const stale = new Set<string>();
  const packing = new Map<string, Promise<unknown>>();

  function register(file: string, legacy = false, discovery = false) {
    const prior = entries.find(e => same(e.file, file));
    if (prior) {
      if ((prior.legacy && !legacy) || (prior.hidden && !discovery)) {
        if (!legacy) prior.legacy = false;
        if (!discovery) delete prior.hidden;
        persist();
      }
      return prior.ref;
    }
    const ref = randomUUID();
    entries.push({ ref, file, legacy });
    persist();
    return ref;
  }

  function lookup(ref: string) {
    const entry = entries.find(e => e.ref === ref);
    if (!entry || entry.hidden) throw new SafeFsError(404, 'Projeto desconhecido.');
    const { file } = entry;
    if (!path.isAbsolute(file) || path.extname(file).toLowerCase() !== '.feng'
      || (!profile && !same(path.dirname(path.dirname(file)), root))) throw new SafeFsError(400, 'Registro inválido.');
    checkName(base(file));
    checkPath(file);
    return entry;
  }

  const folder = (ref: string) => path.dirname(lookup(ref).file);

  function current(ref: string) {
    const { file } = lookup(ref);
    if (!fs.existsSync(workFile(file))) throw new SafeFsError(404, 'Projeto ausente.');
    return file;
  }

  /** o .feng que representa a pasta; undefined = não é um projeto */
  function projectFile(dir: string) {
    if (!fs.existsSync(path.join(dir, WORK))) {
      const file = active(dir);
      const text = file && !isPackage(file) && readable(file);
      if (text && organizedFiles(path.join(dir, 'assets'), text.project)) return;
      return file;
    }
    checkPath(dir);
    const { file } = readState(dir);
    if (file && isFeng(file) && path.basename(file) === file) return path.join(dir, file);
    const known = entries.find(e => same(path.dirname(e.file), dir));
    if (known) return known.file;
    const found = fs.readdirSync(dir).filter(isFeng);
    return path.join(dir, found.length === 1 ? found[0]! : path.basename(dir) + '.feng');
  }

  function list(): ProjectEntry[] {
    checkPath(root);
    for (const d of fs.readdirSync(root, { withFileTypes: true })) {
      if (!d.isDirectory() || d.name.startsWith('.vn-stage-')) continue;
      const dir = path.join(root, d.name);
      try {
        const file = projectFile(dir);
        if (file) register(file, false, true);
        else if (fs.existsSync(path.join(dir, 'project.json')) && !entries.some(e => same(path.dirname(e.file), dir))) {
          checkName(d.name);
          register(path.join(dir, d.name + '.feng'), true);
        }
      } catch (e) {
        if (!(e instanceof SafeFsError)) throw e;
      }
    }
    return entries.filter(e => !e.hidden).map(({ ref, file, legacy }) => {
      const location = path.dirname(file);
      const name = base(file);
      const entry = { ref, location, name, legacy, title: name, modified: 0 };
      try {
        lookup(ref);
        const work = workFile(file);
        const source = [work, file, ...(legacy ? [legacyFile(file)] : [])].find(f => fs.existsSync(f));
        if (!source) {
          if ([work + '.bak', file + '.bak', legacyFile(file)].some(readable)) return entry;
          return { ...entry, missing: true };
        }
        checkPath(source);
        const title = same(source, file) ? inspect(file)?.title : readable(source)?.project.meta.title;
        return { ...entry, modified: fs.statSync(source).mtimeMs, title: title || name };
      } catch {
        return { ...entry, missing: true };
      }
    }).sort((a, b) => b.modified - a.modified);
  }

  function corrupt(file: string): LoadResult {
    return {
      corrupt: true, hasBak: !!(readable(workFile(file) + '.bak') ?? readable(file + '.bak')),
      hasLegacy: !!readable(legacyFile(file)), hasPackage: fs.existsSync(workFile(file)) && !!inspect(file),
    };
  }

  function load(ref: string): LoadResult | null {
    if (!entries.some(e => e.ref === ref && !e.hidden)) return null;
    const { file, legacy } = lookup(ref);
    const dir = path.dirname(file);
    if (!fs.existsSync(dir)) return null;
    const work = workFile(file);
    let migrated = false;
    if (!fs.existsSync(work)) {
      const found = active(dir);
      if (found && !same(found, file)) return null;
      if (found && isPackage(file)) {
        let pkg: OpenPackage | undefined;
        try {
          pkg = openPackage(file);
          extract(pkg, dir);
          writeState(dir, { file: path.basename(file), packed: pkg.manifest?.content, editor: pkg.editor, offer: pkg.editor ?? undefined });
        } catch {
          return corrupt(file);
        } finally {
          pkg?.close();
        }
      } else {
        // Formatos antigos: o texto vai para projeto.json em cópia conferida; o original só muda no próximo .feng.
        const old = found ? readable(file) : legacy && !fs.existsSync(file + '.bak') ? readable(legacyFile(file)) : null;
        if (!old) {
          return found || fs.existsSync(legacyFile(file)) || fs.existsSync(file + '.bak') || fs.existsSync(work + '.bak') ? corrupt(file) : null;
        }
        atomic(work, old.json, true);
        writeState(dir, { file: path.basename(file), packed: found && sha256(old.json) });
        migrated = !found;
      }
    }
    register(file);
    const valid = readable(work);
    if (!valid) return corrupt(file);
    const state = readState(dir);
    if (fs.existsSync(file)) {
      const inside = inspect(file);
      if (inside && inside.content !== state.packed) {
        if (inside.project !== sha256(valid.json)) {
          const mine = { revision: valid.project.meta.revision, savedAt: fs.statSync(work).mtimeMs };
          return { conflict: true, mine, file: { revision: inside.revision, savedAt: inside.savedAt } };
        }
        writeState(dir, { packed: inside.content });
      }
    }
    if (state.offer) writeState(dir, { offer: undefined });
    stale.add(ref); // pack() confere o conteúdo e não faz nada se o .feng já estiver em dia
    return { project: valid.project, ...(migrated && { migrated }), ...(state.offer && { editor: state.offer }) };
  }

  function assetPath(ref: string, file: string) {
    const { mime } = checkAsset(file);
    const full = path.join(path.dirname(current(ref)), 'assets', file);
    checkPath(full);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) throw new SafeFsError(404, 'Asset não encontrado.');
    return { path: full, mime };
  }

  function available(dir: string) {
    checkPath(dir);
    if (fs.existsSync(dir)) throw new SafeFsError(409, 'A pasta já existe. Escolha outro nome.');
  }

  /** Monta a pasta ao lado do destino e só então dá o nome final. */
  function begin(dir: string) {
    checkName(path.basename(dir));
    checkLength(path.join(dir, path.basename(dir) + '.feng'));
    checkLength(path.join(dir, 'assets', randomUUID() + '.tmp'));
    checkPath(path.dirname(dir));
    available(dir);
    const stage = fs.mkdtempSync(path.join(path.dirname(dir), '.vn-stage-'));
    try {
      fs.mkdirSync(path.join(stage, 'assets'));
      return stage;
    } catch (e) {
      fs.rmdirSync(stage);
      throw e;
    }
  }

  function publish(stage: string, dir: string) {
    available(dir);
    fs.renameSync(stage, dir);
    return register(path.join(dir, path.basename(dir) + '.feng'));
  }

  function build(dir: string, fill: (stage: string) => void) {
    const stage = begin(dir);
    try {
      fill(stage);
      return publish(stage, dir);
    } catch (e) {
      fs.rmSync(stage, { recursive: true, force: true });
      throw e;
    }
  }

  function create(name: string, project: Project, parent = root, asset?: (file: string) => Buffer) {
    checkName(name);
    const json = JSON.stringify(project, null, 1);
    parseProject(json);
    const ref = build(path.join(parent, name), stage => {
      for (const file of new Set(project.assets.map(a => a.file))) {
        if (!asset) throw new SafeFsError(400, 'Asset ausente.');
        const bytes = asset(file);
        if (bytes.length > MAX_ASSET_BYTES) throw new SafeFsError(413, 'Asset grande demais.');
        const target = path.join(stage, 'assets', file);
        checkLength(target);
        fs.writeFileSync(target, bytes, { flag: 'wx' });
      }
      atomic(path.join(stage, WORK), json);
      writeState(stage, { file: name + '.feng' });
    });
    stale.add(ref);
    return ref;
  }

  function unpack(source: string, dir: string, newId = false) {
    const pkg = openPackage(source);
    try {
      let { json } = pkg;
      if (newId) {
        const project = parseProject(json);
        project.meta.projectId = randomUUID();
        json = JSON.stringify(project, null, 1);
      }
      const ref = build(dir, stage => {
        extract(pkg, stage, json);
        writeState(stage, { file: path.basename(dir) + '.feng', editor: pkg.editor, offer: pkg.editor ?? undefined });
      });
      stale.add(ref);
      return ref;
    } finally {
      pkg.close();
    }
  }

  function freeName(name: string) {
    let target = name;
    for (let i = 2; fs.existsSync(path.join(root, target)); i++) target = name.slice(0, 170) + '-' + i;
    return target;
  }

  function importFile(file: string, newId = false) {
    const { project, name: raw, text } = peek(file);
    const name = raw.replace(/ \(\d+\)$/, ''); // "Nome (1).feng" é só o navegador baixando de novo
    checkName(name);
    const dir = path.join(root, freeName(name));
    if (!text) return unpack(file, dir, newId);
    // .feng de texto, das versões antigas: traz os assets que estiverem ao lado
    if (newId) project.meta.projectId = randomUUID();
    const from = path.join(path.dirname(file), 'assets');
    const paths = organizedFiles(from, project);
    const ref = build(dir, stage => {
      for (const asset of new Set(project.assets.map(a => a.file))) {
        checkAsset(asset);
        copyAsset(path.join(from, paths?.get(asset) ?? asset), path.join(stage, 'assets', asset), !paths);
      }
      atomic(path.join(stage, WORK), JSON.stringify(project, null, 1));
      writeState(stage, { file: path.basename(dir) + '.feng' });
    });
    stale.add(ref);
    return ref;
  }

  /** Troca o projeto pelo do arquivo. A pasta atual fica inteira, com outro nome, e a ref antiga vai com ela. */
  async function replaceWith(ref: string, source: string) {
    await packing.get(ref)?.catch(() => {});
    const entry = lookup(ref);
    const dir = path.dirname(entry.file);
    checkPath(dir);
    checkPath(source);
    peek(source);
    // Numa pasta com outras coisas da pessoa, nada é renomeado: o arquivo vira um projeto novo.
    if (!dedicated(dir)) {
      const next = importFile(source);
      writeState(dir, { archived: true, ...(same(path.dirname(source), dir) && { packed: inspect(source)?.content }) });
      return next;
    }
    const previous = path.join(path.dirname(dir), path.basename(dir).slice(0, 140) + ` (anterior ${stamp()})`);
    const inside = same(path.dirname(source), dir);
    const { file } = entry;
    fs.renameSync(dir, previous);
    entry.file = path.join(previous, path.basename(file));
    persist();
    try {
      const from = inside ? path.join(previous, path.basename(source)) : source;
      const next = isPackage(from) ? unpack(from, dir) : importFile(from);
      // A cópia anterior já não está em disputa com o arquivo trocado, nem é o projeto principal.
      writeState(previous, { archived: true, ...(inside && { packed: inspect(from)?.content }) });
      stale.add(ref);
      return next;
    } catch (e) {
      fs.renameSync(previous, dir);
      entry.file = file;
      persist();
      throw e;
    }
  }

  /** Um asset que sumiu da pasta volta do último .feng, antes que ele seja refeito sem a única cópia. */
  function restoreAssets(file: string, project: Project, at: (f: string) => string) {
    const missing = missingAssets(project, at);
    if (!missing.length || !inspect(file) || !isPackage(file)) return;
    const pkg = openPackage(file);
    try {
      const inside = new Set(pkg.assets);
      for (const name of missing) {
        if (!inside.has(name)) continue;
        fs.mkdirSync(path.dirname(at(name)), { recursive: true });
        placeBytes(at(name), pkg.readAsset(name));
      }
    } finally {
      pkg.close();
    }
  }

  /** Deixa o .feng da pasta igual ao projeto gravado. Nunca passa por cima de um .feng que não é nosso. */
  async function refresh(ref: string, editor?: string) {
    const file = current(ref);
    const dir = path.dirname(file);
    checkPath(file);
    const { json, project } = readValid(workFile(file));
    const state = readState(dir);
    const layout = editor ?? state.editor ?? null;
    const at = (f: string) => path.join(dir, 'assets', checkAsset(f) && f);
    checkPath(path.join(dir, 'assets'));
    if (fs.existsSync(file)) restoreAssets(file, project, at);
    const key = contentKey(json, layout, missingAssets(project, at));
    if (editor !== undefined && editor !== state.editor) writeState(dir, { editor });
    stale.delete(ref);
    for (const name of fs.readdirSync(dir)) { // sobras de uma queda no meio da gravação
      if (!/^[0-9a-f-]{36}\.tmp$/.test(name)) continue;
      const left = path.join(dir, name);
      if (Date.now() - fs.statSync(left).mtimeMs > 60 * 60 * 1000) fs.rmSync(left, { force: true });
    }
    try {
      const changed = () => new SafeFsError(409, 'O arquivo .feng da pasta foi trocado por fora. Feche e abra o projeto para escolher a versão.');
      const seen = signature(file);
      if (seen) {
        const inside = inspect(file);
        if (inside?.content === key) {
          if (state.packed !== key) writeState(dir, { packed: key });
          return;
        }
        if (!inside) fs.copyFileSync(file, file + '.' + randomUUID() + '.corrupt', fs.constants.COPYFILE_EXCL);
        else if (inside.content !== state.packed) throw changed();
      }
      const done = await writePackage(file, {
        json, project, editor: layout, engine, assetPath: at,
        beforeReplace() { if (signature(file) !== seen) throw changed(); },
      });
      writeState(dir, { file: path.basename(file), packed: done.content });
    } catch (e) {
      stale.add(ref);
      throw e;
    }
  }

  function pack(ref: string, editor?: string) {
    const next = (packing.get(ref) ?? Promise.resolve()).catch(() => {}).then(() => refresh(ref, editor));
    packing.set(ref, next);
    return next.finally(() => { if (packing.get(ref) === next) packing.delete(ref); });
  }

  /** Copia o rascunho sem salvar, empacotar ou restaurar nada na pasta de origem. */
  async function saveAs(ref: string, project: Project, editor: string | undefined, target: string) {
    const source = current(ref);
    const parent = path.dirname(target);
    const name = isFeng(target) ? base(target) : path.basename(target);
    checkName(name);
    if (!path.isAbsolute(target) || (!profile && !same(parent, root))) throw new SafeFsError(400, 'Escolha uma pasta de projetos.');
    checkPath(parent);
    for (let dir = parent; ; dir = path.dirname(dir)) {
      if ([WORK, 'project.json', STATE].some(f => fs.existsSync(path.join(dir, f)))
        || (fs.existsSync(path.join(dir, 'assets')) && fs.readdirSync(dir).some(isFeng))) {
        throw new SafeFsError(409, 'Escolha um local fora da pasta de um projeto.');
      }
      if (dir === path.dirname(dir)) break;
    }
    const copy = parseProject(JSON.stringify(project));
    if (copy.meta.projectId !== readValid(workFile(source)).project.meta.projectId) throw new SafeFsError(409, 'O projeto em disco mudou.');
    copy.meta = { ...copy.meta, title: name, projectId: randomUUID() };
    const json = JSON.stringify(copy, null, 1);
    const dir = path.join(parent, name);
    const stage = begin(dir);
    try {
      const at = (file: string) => path.join(stage, 'assets', file);
      for (const file of new Set(copy.assets.map(a => a.file))) {
        copyAsset(path.join(path.dirname(source), 'assets', file), at(file), true);
      }
      restoreAssets(source, copy, at);
      atomic(path.join(stage, WORK), json);
      const file = path.join(stage, name + '.feng');
      const layout = editor ?? readState(path.dirname(source)).editor;
      const done = await writePackage(file, { json, project: copy, editor: layout, engine, assetPath: at });
      const pkg = openPackage(file);
      try {
        for (const asset of pkg.assets) pkg.readAsset(asset); // confere também o CRC de cada arquivo
      } finally {
        pkg.close();
      }
      writeState(stage, { file: path.basename(file), packed: done.content, editor: layout });
      return publish(stage, dir);
    } catch (e) {
      fs.rmSync(stage, { recursive: true, force: true });
      throw e;
    }
  }

  return {
    root, list, load, create, assetPath, importFile, replaceWith, pack, saveAs,
    /** refaz os .feng atrasados (ao sair); devolve o que não deu certo */
    async flush() {
      const errors: string[] = [];
      const failed = new Set<string>();
      for (;;) { // inclui gravações em andamento e o que for salvo enquanto esperamos
        const ref = [...stale, ...packing.keys()].find(r => !failed.has(r));
        if (!ref) return errors;
        await pack(ref).catch((e: Error) => {
          failed.add(ref);
          errors.push(`${base(entries.find(x => x.ref === ref)?.file ?? '')}: ${e.message}`);
        });
      }
    },
    get pending() {
      return stale.size > 0 || packing.size > 0;
    },
    /** ref se o arquivo é o de um projeto que já tem pasta; null = arquivo avulso, para importar */
    openFile(file: string) {
      if (!path.isAbsolute(file) || !isFeng(file)) throw new SafeFsError(400, 'Escolha um .feng.');
      checkPath(file);
      if (!fs.existsSync(file)) throw new SafeFsError(404, 'Projeto ausente.');
      const dir = path.dirname(file);
      const hasWork = fs.existsSync(path.join(dir, WORK));
      if (isPackage(file)) {
        if (hasWork ? !same(projectFile(dir)!, file) : !same(path.dirname(dir), root) || fs.readdirSync(dir).filter(isFeng).length > 1) return null;
      } else {
        const text = readable(file);
        // Um .zip organizado que alguém extraiu: abre por cópia, com os nomes internos de volta.
        if (text && organizedFiles(path.join(dir, 'assets'), text.project)) return null;
        if (hasWork ? !same(projectFile(dir)!, file) : !dedicated(dir) && !same(path.dirname(dir), root)) return null;
      }
      const found = hasWork ? projectFile(dir) : active(dir);
      if (!found || !same(found, file)) throw new SafeFsError(404, 'Projeto ausente.');
      return register(found);
    },
    /** projeto da lista com o mesmo projectId do arquivo */
    twin(file: string) {
      const { project, savedAt } = peek(file);
      const { projectId, revision } = project.meta;
      for (const { ref, title, modified, missing } of list()) {
        const mine = missing ? null : readable(workFile(lookup(ref).file));
        if (mine?.project.meta.projectId !== projectId || readState(folder(ref)).archived) continue;
        return {
          ref, title, mine: { revision: mine.project.meta.revision, savedAt: modified },
          file: { revision, savedAt },
        };
      }
      return null;
    },
    /** depois de um conflito: devolve a ref que deve ser aberta; a outra versão continua guardada */
    async resolve(ref: string, keep: 'mine' | 'file') {
      const file = current(ref);
      const dir = path.dirname(file);
      const inside = inspect(file);
      if (keep !== 'mine' && keep !== 'file') throw new SafeFsError(400, 'Escolha inválida.');
      if (!inside) return ref;
      if (isPackage(file)) {
        if (keep === 'file') return replaceWith(ref, file);
        importFile(file, true);
      } else {
        // .feng de texto, de uma versão antiga: usa os mesmos assets da pasta
        const { project } = readValid(file);
        const copy = { ...project, meta: { ...project.meta, projectId: randomUUID() } };
        const other = create(freeName(base(file)), copy, root, f => fs.readFileSync(assetPath(ref, f).path));
        writeState(dir, { packed: inside.content });
        stale.add(ref);
        return keep === 'file' ? other : ref;
      }
      writeState(dir, { packed: inside.content });
      stale.add(ref);
      return ref;
    },
    location: folder,
    forget(ref: string) {
      const entry = entries.find(e => e.ref === ref);
      if (entry) {
        const dir = path.dirname(entry.file);
        const alive = entry.legacy || fs.existsSync(entry.file) || fs.existsSync(path.join(dir, WORK));
        if (same(path.dirname(dir), root) && alive) entry.hidden = true;
        else entries.splice(entries.indexOf(entry), 1);
        persist();
      }
    },
    writeProject(ref: string, json: string) {
      const next = parseProject(json);
      const work = workFile(current(ref));
      const prior = readValid(work);
      if (prior.project.meta.projectId !== next.meta.projectId) throw new SafeFsError(409, 'O projeto em disco mudou.');
      atomic(work + '.bak', prior.json);
      atomic(work, json);
      stale.add(ref);
    },
    recover(ref: string, from: 'bak' | 'legacy' | 'package') {
      if (from !== 'bak' && from !== 'legacy' && from !== 'package') throw new SafeFsError(400, 'Origem inválida.');
      const { file } = lookup(ref);
      const dir = path.dirname(file);
      const work = workFile(file);
      const state = load(ref);
      if (!state || !('corrupt' in state)) throw new SafeFsError(409, 'O projeto não precisa de recuperação.');
      const aside = () => {
        if (fs.existsSync(work)) fs.renameSync(work, work + '.' + randomUUID() + '.corrupt');
      };
      if (from === 'package') {
        const pkg = openPackage(file);
        try {
          aside();
          extract(pkg, dir);
        } finally {
          pkg.close();
        }
      } else {
        const bak = readable(work + '.bak') ? work + '.bak' : file + '.bak';
        const source = readValid(from === 'bak' ? bak : legacyFile(file));
        aside();
        atomic(work, source.json, true);
      }
      // O .feng que estava aqui já foi considerado: daqui em diante ele pode ser refeito.
      writeState(dir, { file: path.basename(file), packed: fs.existsSync(file) ? inspect(file)?.content : undefined });
      register(file);
      stale.add(ref);
      return readValid(work).project;
    },
    duplicate(ref: string, name: string) {
      const { project } = readValid(workFile(current(ref)));
      project.meta.projectId = randomUUID();
      project.meta.title = name;
      return create(name, project, root, file => fs.readFileSync(assetPath(ref, file).path));
    },
    /** grava o projeto completo em `target`; devolve tamanho e o que faltou */
    async exportPackage(ref: string, target: string, editor?: string) {
      const file = current(ref);
      if (!isFeng(target) && path.extname(target).toLowerCase() !== '.zip') throw new SafeFsError(400, 'Escolha um arquivo .feng ou .zip.');
      checkLength(target);
      await pack(ref, editor);
      if (same(target, file)) {
        const pkg = openPackage(file);
        pkg.close();
        return { size: fs.statSync(file).size, missing: pkg.manifest!.missing.length };
      }
      checkPath(target);
      const dir = path.dirname(file);
      const { json, project } = readValid(workFile(file));
      const { size, missing } = await writePackage(target, {
        json, project, engine, editor: readState(dir).editor, assetPath: f => path.join(dir, 'assets', f),
      });
      return { size, missing: missing.length };
    },
    listAssets(ref: string) {
      const dir = path.join(path.dirname(current(ref)), 'assets');
      checkPath(dir);
      if (!fs.lstatSync(dir, { throwIfNoEntry: false })) return [];
      return fs.readdirSync(dir).filter(name => {
        const stat = fs.lstatSync(path.join(dir, name));
        return stat.isFile() && stat.nlink === 1;
      });
    },
    writeAsset(ref: string, originalName: string, bytes: Buffer) {
      if (bytes.length > MAX_ASSET_BYTES) throw new SafeFsError(413, 'Arquivo grande demais (máx. 50 MB).');
      const ext = path.extname(originalName).slice(1).toLowerCase();
      const info = Object.hasOwn(ASSET_EXTS, ext) ? ASSET_EXTS[ext] : undefined;
      if (!info) throw new SafeFsError(415, 'Extensão não permitida: .' + ext);
      const file = randomUUID().replace(/-/g, '').slice(0, 24) + '.' + ext;
      const dir = path.join(path.dirname(current(ref)), 'assets');
      checkPath(dir);
      fs.mkdirSync(dir, { recursive: true });
      checkLength(path.join(dir, file));
      fs.writeFileSync(path.join(dir, file), bytes, { flag: 'wx' });
      return { file, kind: info.kind };
    },
  };
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

function hostOnly(hostHeader: string): string {
  if (hostHeader.startsWith('[')) return hostHeader.slice(0, hostHeader.indexOf(']') + 1);
  return hostHeader.split(':')[0] ?? '';
}

/** Escrita so de pagina local do editor: Host e Origin loopback + header proprio (R1.10). */
export function isTrustedWrite(headers: Record<string, string | string[] | undefined>): boolean {
  const host = String(headers.host ?? '');
  if (!LOOPBACK_HOSTS.has(hostOnly(host))) return false;
  const origin = headers.origin;
  if (typeof origin !== 'string') return false;
  try {
    const u = new URL(origin);
    if (!LOOPBACK_HOSTS.has(u.hostname)) return false;
  } catch {
    return false;
  }
  return headers['x-vn-editor'] === '1';
}
