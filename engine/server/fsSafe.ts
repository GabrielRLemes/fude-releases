import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Project } from '../src/core/types';
import type { LoadResult, ProjectEntry } from '../src/editor/projectStore';
import { readPackage, writePackage } from './projectPackage';
import {
  ASSET_EXTS, MAX_ASSET_BYTES, SafeFsError, atomic, checkAsset, checkName, checkPath, parseProject, readValid,
} from './projectFiles';
export { MAX_ASSET_BYTES, MAX_PROJECT_BYTES, SafeFsError } from './projectFiles';

interface Registration { ref: string; file: string; legacy: boolean; hidden?: boolean }
const same = (a: string, b: string) => path.relative(a, b) === '';
const legacyFile = (file: string) => path.join(path.dirname(file), 'project.json');
const base = (file: string) => path.parse(file).name;

function active(dir: string) {
  checkPath(dir);
  const files = fs.readdirSync(dir).filter(f => path.extname(f).toLowerCase() === '.feng');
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

export function createSafeProjects(projectsRoot: string, profile?: string) {
  const root = path.resolve(projectsRoot);
  const registry = path.resolve(profile ?? root, 'project-refs.json');
  checkPath(root);
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(path.dirname(registry), { recursive: true });
  checkPath(registry);
  const entries: Registration[] = fs.existsSync(registry) ? JSON.parse(fs.readFileSync(registry, 'utf8')) : [];
  const persist = () => atomic(registry, JSON.stringify(entries));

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

  function current(ref: string) {
    const { file } = lookup(ref);
    if (!fs.existsSync(file) || !same(active(path.dirname(file)) ?? '', file)) throw new SafeFsError(404, 'Projeto ausente.');
    return file;
  }

  function list(): ProjectEntry[] {
    checkPath(root);
    for (const d of fs.readdirSync(root, { withFileTypes: true })) {
      if (!d.isDirectory() || d.name.startsWith('.vn-stage-')) continue;
      const dir = path.join(root, d.name);
      try {
        const file = active(dir);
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
        const source = legacy ? legacyFile(file) : file;
        checkPath(source);
        if (!legacy && !fs.existsSync(source) && (readable(file + '.bak') || readable(legacyFile(file)))) return entry;
        const modified = fs.statSync(source).mtimeMs;
        return { ...entry, modified, title: readable(source)?.project.meta.title || name };
      } catch {
        return { ...entry, missing: true };
      }
    }).sort((a, b) => b.modified - a.modified);
  }

  function load(ref: string): LoadResult | null {
    if (!entries.some(e => e.ref === ref && !e.hidden)) return null;
    const { file, legacy } = lookup(ref);
    const dir = path.dirname(file);
    if (!fs.existsSync(dir)) return null;
    const found = active(dir);
    if (found && !same(found, file)) return null;
    const old = legacyFile(file);
    if (!found && legacy && fs.existsSync(old) && !fs.existsSync(file + '.bak')) {
      const source = readable(old);
      if (source) {
        atomic(file, source.json, true);
        register(file);
        return { project: source.project, migrated: true };
      }
    }
    if (!found && !fs.existsSync(old) && !fs.existsSync(file + '.bak')) return null;
    if (found) {
      register(file);
      const valid = readable(file);
      if (valid) return { project: valid.project };
    }
    return { corrupt: true, hasBak: !!readable(file + '.bak'), hasLegacy: !!readable(old) };
  }

  function assetPath(ref: string, file: string) {
    const { mime } = checkAsset(file);
    const full = path.join(path.dirname(current(ref)), 'assets', file);
    checkPath(full);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) throw new SafeFsError(404, 'Asset não encontrado.');
    return { path: full, mime };
  }

  function create(name: string, project: Project, parent = root, asset?: (file: string) => Buffer) {
    checkName(name);
    checkPath(parent);
    const dir = path.join(parent, name);
    checkPath(dir);
    if (fs.existsSync(dir)) throw new SafeFsError(409, 'A pasta já existe. Escolha outro nome.');
    const json = JSON.stringify(project, null, 1);
    parseProject(json);
    const stage = fs.mkdtempSync(path.join(parent, '.vn-stage-'));
    try {
      fs.mkdirSync(path.join(stage, 'assets'));
      for (const file of new Set(project.assets.map(a => a.file))) {
        if (!asset) throw new SafeFsError(400, 'Asset ausente.');
        const bytes = asset(file);
        if (bytes.length > MAX_ASSET_BYTES) throw new SafeFsError(413, 'Asset grande demais.');
        fs.writeFileSync(path.join(stage, 'assets', file), bytes, { flag: 'wx' });
      }
      atomic(path.join(stage, name + '.feng'), json);
      fs.renameSync(stage, dir);
    } catch (e) {
      fs.rmSync(stage, { recursive: true, force: true });
      throw e;
    }
    return register(path.join(dir, name + '.feng'));
  }

  return {
    root, list, load, create, assetPath,
    openFile(file: string) {
      if (!path.isAbsolute(file) || path.extname(file).toLowerCase() !== '.feng') throw new SafeFsError(400, 'Escolha um .feng.');
      const found = active(path.dirname(file));
      if (!found || !same(found, file)) throw new SafeFsError(404, 'Projeto ausente.');
      return register(found);
    },
    location(ref: string) {
      return path.dirname(lookup(ref).file);
    },
    forget(ref: string) {
      const entry = entries.find(e => e.ref === ref);
      if (entry) {
        if (same(path.dirname(path.dirname(entry.file)), root) && (fs.existsSync(entry.file) || entry.legacy)) entry.hidden = true;
        else entries.splice(entries.indexOf(entry), 1);
        persist();
      }
    },
    writeProject(ref: string, json: string) {
      const next = parseProject(json);
      const file = current(ref);
      const prior = readValid(file);
      if (prior.project.meta.projectId !== next.meta.projectId) throw new SafeFsError(409, 'O projeto em disco mudou.');
      atomic(file + '.bak', prior.json);
      atomic(file, json);
    },
    recover(ref: string, from: 'bak' | 'legacy') {
      if (from !== 'bak' && from !== 'legacy') throw new SafeFsError(400, 'Origem inválida.');
      const { file } = lookup(ref);
      const state = load(ref);
      if (!state || !('corrupt' in state)) throw new SafeFsError(409, 'O projeto não precisa de recuperação.');
      const source = readValid(from === 'bak' ? file + '.bak' : legacyFile(file));
      if (fs.existsSync(file)) fs.copyFileSync(file, file + '.' + randomUUID() + '.corrupt', fs.constants.COPYFILE_EXCL);
      atomic(file, source.json);
      register(file);
      return source.project;
    },
    duplicate(ref: string, name: string) {
      const { project } = readValid(current(ref));
      project.meta.projectId = randomUUID();
      project.meta.title = name;
      return create(name, project, root, file => fs.readFileSync(assetPath(ref, file).path));
    },
    exportPackage(ref: string, target: string) {
      const file = current(ref);
      checkPath(target);
      writePackage(target, base(file), readValid(file).project, f => assetPath(ref, f).path);
    },
    importPackage(file: string) {
      checkPath(file);
      const { name, project, assets } = readPackage(file);
      checkName(name);
      let target = name;
      for (let i = 2; fs.existsSync(path.join(root, target)); i++) target = name.slice(0, 170) + '-' + i;
      return create(target, project, root, f => assets.get(f)!);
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
