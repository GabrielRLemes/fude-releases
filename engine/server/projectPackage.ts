// Arquivo .feng: um ZIP32 com o projeto inteiro (texto, imagens, sons, vídeos e arrumação do editor).
// Escrita e leitura andam entrada por entrada, para projetos grandes não ocuparem a memória toda.
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';
import type { Project } from '../src/core/types';
import { assetPaths, folderPaths } from '../src/core/assetFolders';
import { ASSET_EXTS, MAX_ASSET_BYTES, MAX_PROJECT_BYTES, SafeFsError, checkLength, checkName as checkProjectName } from './projectFiles';

export const PACKAGE_VERSION = 2;
const MAX_ENTRIES = 20000;
const MAX_FILE = 4_000_000_000; // ZIP32 acaba em 4 GiB
const MAX_SMALL = 1024 * 1024; // feng.json e editor.json
const MANIFEST = 'feng.json';
const PROJECT = 'projeto.json';
const EDITOR = 'editor.json';
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export interface Manifest {
  format: 'fude-project';
  version: number;
  engine: string;
  savedAt: string;
  title: string;
  projectId: string;
  revision: number;
  projectSha256: string;
  /** identifica tudo que está aqui dentro: projeto, editor e faltantes */
  content: string;
  /** arquivos do catálogo que não existiam no disco quando o .feng foi feito */
  missing: string[];
}

export const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');

function check(ok: unknown, message = 'Arquivo .feng inválido ou incompatível.'): asserts ok {
  if (!ok) throw new SafeFsError(400, message);
}

function checkName(name: string) {
  const reserved = /^(con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(\.|$)/i;
  check(name.length > 0 && name.length <= 250 && !reserved.test(name)
    && !/[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(name), 'Nome de projeto inválido no arquivo.');
}

function assetKind(file: string) {
  const ext = path.extname(file).slice(1);
  check(/^[a-f0-9]{24}\.[a-z0-9]{2,5}$/.test(file) && Object.hasOwn(ASSET_EXTS, ext), 'Asset inválido no arquivo.');
  return ASSET_EXTS[ext]!.kind;
}

function references(project: Project) {
  check(project?.formatVersion === 1 && Array.isArray(project.assets), 'Projeto inválido no arquivo.');
  const files = new Set<string>();
  for (const asset of project.assets) {
    check(typeof asset?.file === 'string' && assetKind(asset.file) === asset.kind, 'Tipo de asset inválido no arquivo.');
    files.add(asset.file);
  }
  check(files.size < MAX_ENTRIES - 3, 'O projeto tem arquivos demais.');
  return files;
}

// ---------------------------------------------------------------- escrita

export interface PackageSource {
  /** texto exato do projeto; o sha dele identifica esta versão */
  json: string;
  project: Project;
  editor?: string | null;
  engine: string;
  assetPath(file: string): string;
  /** última conferência antes de trocar o arquivo de destino; lança para desistir */
  beforeReplace?(): void;
}

/** Os arquivos de assets nunca mudam depois de criados, então os nomes no projeto já os identificam. */
export const contentKey = (json: string, editor: string | null | undefined, missing: string[]) =>
  sha256(JSON.stringify([sha256(json), editor ?? '', [...missing].sort()]));

export const missingAssets = (project: Project, assetPath: (file: string) => string) =>
  [...references(project)].filter(name => !fs.lstatSync(assetPath(name), { throwIfNoEntry: false }));

export async function writePackage(file: string, source: PackageSource): Promise<Manifest & { size: number }> {
  const { project } = source;
  checkLength(file);
  const organized = path.extname(file).toLowerCase() === '.zip';
  const name = path.parse(file).name;
  if (organized) checkProjectName(name);
  const json = Buffer.from(source.json);
  check(json.length <= MAX_PROJECT_BYTES, 'Projeto grande demais para o arquivo.');
  const files: { name: string; from: string; size: number }[] = [];
  const missing: string[] = [];
  for (const name of references(project)) {
    const from = source.assetPath(name);
    const stat = await fs.promises.lstat(from).catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return null;
      throw e;
    });
    if (!stat) missing.push(name);
    else {
      check(stat.isFile() && stat.nlink === 1 && stat.size <= MAX_ASSET_BYTES, 'Arquivo inválido ou grande demais: ' + name);
      files.push({ name, from, size: stat.size });
    }
  }
  check(files.reduce((sum, f) => sum + f.size + 200, json.length + 2 * MAX_SMALL) < MAX_FILE, 'O projeto passa de 4 GB, o limite do arquivo .feng.');
  const manifest: Manifest = {
    format: 'fude-project', version: PACKAGE_VERSION, engine: source.engine, savedAt: new Date().toISOString(),
    title: project.meta.title, projectId: project.meta.projectId, revision: project.meta.revision,
    projectSha256: sha256(json), content: contentKey(source.json, source.editor, missing), missing,
  };

  const paths = organized ? assetPaths(project) : null;
  const folders = organized ? ['', ...folderPaths(project)] : [];
  if (organized) {
    check(!missing.length, 'Há arquivos ausentes. Restaure-os antes de exportar a pasta organizada.');
    check(1 + files.length + folders.length <= MAX_ENTRIES, 'O projeto tem arquivos e pastas demais.');
  }
  const tmp = path.join(path.dirname(file), randomUUID() + '.tmp');
  checkLength(tmp);
  const out = await fs.promises.open(tmp, 'wx');
  const central: Buffer[] = [];
  let offset = 0;
  async function add(name: string, bytes: Buffer, compress: boolean) {
    const body = compress ? deflateRawSync(bytes) : bytes;
    const label = Buffer.from(name);
    const head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0);
    head.writeUInt16LE(0x800, 2);
    head.writeUInt16LE(compress ? 8 : 0, 4);
    head.writeUInt16LE(0x21, 8); // 1º/1/1980: o arquivo não revela horários
    head.writeUInt32LE(crc32(bytes), 10);
    head.writeUInt32LE(body.length, 14);
    head.writeUInt32LE(bytes.length, 18);
    head.writeUInt16LE(label.length, 22);
    const local = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), head, label]);
    const entry = Buffer.alloc(16);
    if (name.endsWith('/')) entry.writeUInt32LE(0x10, 8);
    entry.writeUInt32LE(offset, 12);
    central.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00', 'latin1'), head, entry.subarray(2), label]));
    await out.writeFile(local);
    await out.writeFile(body);
    offset += local.length + body.length;
  }
  try {
    try {
      if (paths) {
        await add(name + '.feng', json, true);
        for (const folder of folders) await add(folder ? 'assets/' + folder + '/' : 'assets/', Buffer.alloc(0), false);
      } else {
        await add(MANIFEST, Buffer.from(JSON.stringify(manifest, null, 1)), true);
        await add(PROJECT, json, true);
        if (source.editor) await add(EDITOR, Buffer.from(source.editor), true);
      }
      for (const { name, from, size } of files) {
        const bytes = await fs.promises.readFile(from);
        check(bytes.length === size, 'Um arquivo mudou durante a gravação: ' + name);
        await add('assets/' + (paths?.get(name) ?? name), bytes, false);
      }
      const directory = Buffer.concat(central);
      check(offset + directory.length + 22 < 0xffffffff, 'O projeto passa de 4 GB, o limite do arquivo .feng.');
      const end = Buffer.alloc(22);
      end.writeUInt32LE(0x06054b50, 0);
      end.writeUInt16LE(central.length, 8);
      end.writeUInt16LE(central.length, 10);
      end.writeUInt32LE(directory.length, 12);
      end.writeUInt32LE(offset, 16);
      await out.writeFile(Buffer.concat([directory, end]));
      await out.sync();
    } finally {
      await out.close();
    }
    const size = (await fs.promises.stat(tmp)).size;
    openPackage(tmp).close(); // nunca troca o arquivo bom por um que não abre
    source.beforeReplace?.();
    fs.renameSync(tmp, file);
    return { ...manifest, size };
  } finally {
    await fs.promises.rm(tmp, { force: true });
  }
}

// ---------------------------------------------------------------- leitura

interface Entry { name: string; start: number; compressed: number; size: number; method: number; crc: number }

/** Os primeiros bytes dizem se é o arquivo completo ou o texto JSON das versões antigas. */
export function isPackage(file: string) {
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(4);
    return fs.readSync(fd, head, 0, 4, 0) === 4 && head.readUInt32LE(0) === 0x04034b50;
  } finally {
    fs.closeSync(fd);
  }
}

export interface OpenPackage {
  /** null nos pacotes .zip das versões antigas e nos organizados */
  manifest: Manifest | null;
  /** nome sugerido para a pasta, só nos pacotes .zip */
  name: string | null;
  json: string;
  project: Project;
  editor: string | null;
  assets: string[];
  readAsset(file: string): Buffer;
  close(): void;
}

// Subconjunto de ZIP: ZIP32, arquivos regulares, sem extras, comentários ou descritores.
// Diretório central e cabeçalhos locais são conferidos antes de usar qualquer entrada.
export function openPackage(file: string): OpenPackage {
  const stat = fs.lstatSync(file);
  check(stat.isFile() && stat.size <= MAX_FILE + MAX_ENTRIES * 300, 'Arquivo inválido ou grande demais.');
  const fd = fs.openSync(file, 'r');
  try {
    const bytesAt = (position: number, length: number) => {
      const bytes = Buffer.allocUnsafe(length);
      for (let done = 0; done < length;) {
        const count = fs.readSync(fd, bytes, done, length - done, position + done);
        check(count > 0);
        done += count;
      }
      return bytes;
    };
    const end = stat.size - 22;
    check(end >= 0);
    const tail = bytesAt(end, 22);
    check(tail.readUInt32LE(0) === 0x06054b50 && tail.readUInt16LE(20) === 0);
    const count = tail.readUInt16LE(10);
    check(count > 0 && count <= MAX_ENTRIES, 'Quantidade inválida de entradas no arquivo.');
    check(tail.readUInt32LE(4) === 0 && tail.readUInt16LE(8) === count);
    const central = tail.readUInt32LE(16);
    const directorySize = tail.readUInt32LE(12);
    check(central + directorySize === end && directorySize <= MAX_ENTRIES * 820);
    const directory = bytesAt(central, directorySize);
    const entries = new Map<string, Entry>();
    const seen = new Set<string>();
    let cursor = 0;
    let local = 0;
    let total = 0;
    for (let i = 0; i < count; i++) {
      check(cursor + 46 <= directorySize && directory.readUInt32LE(cursor) === 0x02014b50);
      const flags = directory.readUInt16LE(cursor + 8);
      const method = directory.readUInt16LE(cursor + 10);
      const crc = directory.readUInt32LE(cursor + 16);
      const compressed = directory.readUInt32LE(cursor + 20);
      const size = directory.readUInt32LE(cursor + 24);
      const length = directory.readUInt16LE(cursor + 28);
      const attrs = directory.readUInt32LE(cursor + 38);
      const type = attrs >>> 28;
      check((type === 0 || type === 8 || type === 4) && !(attrs & 0x400), 'Links não são permitidos no arquivo.');
      check((flags & ~0x806) === 0 && (method === 0 || method === 8) && (method === 8 || size === compressed));
      check(directory.readUInt32LE(cursor + 30) === 0 && directory.readUInt16LE(cursor + 34) === 0);
      check(directory.readUInt32LE(cursor + 42) === local && cursor + 46 + length <= directorySize);
      const start = local + 30 + length;
      check(start + compressed <= central);
      const header = bytesAt(local, 30 + length);
      const raw = directory.subarray(cursor + 46, cursor + 46 + length);
      check(header.readUInt32LE(0) === 0x04034b50 && header.readUInt16LE(28) === 0
        && header.subarray(4, 28).equals(directory.subarray(cursor + 6, cursor + 30)) && raw.equals(header.subarray(30)));
      const name = utf8.decode(raw);
      const folder = name.endsWith('/');
      check(folder ? type !== 8 && !size && !crc && (!method || compressed === 2 && bytesAt(start, 2).readUInt16LE() === 3)
        : type !== 4 && !(attrs & 0x10),
        'Pasta inválida no arquivo.');
      const key = (folder ? name.slice(0, -1) : name).normalize('NFC').toUpperCase();
      check(!seen.has(key), 'Entrada duplicada no arquivo.');
      seen.add(key);
      let limit = MAX_SMALL;
      if (name.startsWith('assets/')) {
        const relative = name.slice(7, folder ? -1 : undefined);
        if (name !== 'assets/') {
          const parts = relative.split('/');
          check(relative.length <= 180 && parts.length <= (folder ? 8 : 9));
          for (const part of parts) {
            check(part.length <= 80);
            checkName(part);
          }
        }
        limit = MAX_ASSET_BYTES;
      } else if (name !== MANIFEST && name !== EDITOR) {
        if (name !== PROJECT) {
          check(name.endsWith('.feng'));
          checkName(name.slice(0, -5));
        }
        limit = MAX_PROJECT_BYTES;
      }
      total += size;
      check(size <= limit && compressed <= limit + 65536 && total <= MAX_FILE, 'Conteúdo grande demais no arquivo.');
      entries.set(name, { name, start, compressed, size, method, crc });
      cursor += 46 + length;
      local = start + compressed;
    }
    check(cursor === directorySize && local === central);

    const read = ({ start, compressed, size, method, crc }: Entry) => {
      const input = bytesAt(start, compressed);
      // O limite do zlib interrompe a expansão mesmo se o tamanho declarado for falso.
      const bytes = method === 0 ? input : inflateRawSync(input, { maxOutputLength: Math.max(1, size) });
      check(bytes.length === size && crc32(bytes) === crc, 'Conteúdo corrompido no arquivo.');
      return bytes;
    };
    const text = (name: string) => utf8.decode(read(entries.get(name)!));
    const old = [...entries.keys()].filter(name => name.endsWith('.feng'));
    let manifest: Manifest | null = null;
    if (entries.has(MANIFEST)) {
      const m = manifest = JSON.parse(text(MANIFEST)) as Manifest;
      check(m?.format === 'fude-project' && Number.isInteger(m.version));
      check(m.version <= PACKAGE_VERSION, 'Este projeto foi feito numa versão mais nova do Fude. Atualize a engine pelo launcher.');
      check(m.version === PACKAGE_VERSION && !old.length && entries.has(PROJECT) && typeof m.projectSha256 === 'string'
        && typeof m.content === 'string'
        && Array.isArray(m.missing) && m.missing.every(f => typeof f === 'string'));
    } else check(old.length === 1 && !entries.has(PROJECT) && !entries.has(EDITOR), 'O arquivo deve conter um projeto, e só um.');
    const json = text(manifest ? PROJECT : old[0]!);
    const project = JSON.parse(json) as Project;
    const expected = references(project);
    if (manifest) {
      check(sha256(json) === manifest.projectSha256, 'Conteúdo corrompido no arquivo.');
      for (const name of manifest.missing) check(expected.delete(name));
    }
    const editor = entries.has(EDITOR) ? text(EDITOR) : null;
    check(!manifest || contentKey(json, editor, manifest.missing) === manifest.content, 'Conteúdo corrompido no arquivo.');
    const folders = [...entries.keys()].filter(name => name.endsWith('/'));
    const files = [...entries.keys()].filter(name => name.startsWith('assets/') && !name.endsWith('/'));
    const assets = [...expected];
    const paths = manifest ? null : assetPaths(project);
    const allowed = new Set(paths ? ['assets/', ...folderPaths(project).map(p => 'assets/' + p + '/')] : []);
    check(folders.every(f => allowed.has(f)), 'Pasta inesperada no arquivo.');
    // O pacote inteiro deve seguir um único esquema, inclusive se o ZIP antigo declarar assets/.
    const organized = paths && assets.every(name => entries.has('assets/' + paths.get(name)));
    if (!organized) check(folders.every(f => f === 'assets/'), 'Pasta inesperada no arquivo.');
    const entry = (name: string) => entries.get('assets/' + (organized ? paths.get(name) : name));
    check(assets.length === files.length && assets.every(entry), 'Assets ausentes ou extras no arquivo.');
    return {
      manifest, json, project, assets, editor,
      name: manifest ? null : old[0]!.slice(0, -5),
      readAsset: name => read(entry(name)!),
      close: () => fs.closeSync(fd),
    };
  } catch (e) {
    fs.closeSync(fd);
    throw e;
  }
}
