import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { crc32, inflateRawSync } from 'node:zlib';
import { zipSync, type Zippable } from 'fflate';
import type { Project } from '../src/core/types';
import { ASSET_EXTS, MAX_ASSET_BYTES, MAX_PROJECT_BYTES } from './projectFiles';

const MAX_ENTRIES = 4096;
const MAX_TOTAL = 256 * 1024 * 1024;
const MAX_ZIP = MAX_TOTAL + 4 * 1024 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function check(ok: unknown, message = 'Pacote ZIP inválido ou incompatível.'): asserts ok {
  if (!ok) throw new Error(message);
}

function checkName(name: string) {
  const reserved = /^(con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(\.|$)/i;
  check(name.length > 0 && name.length <= 250 && !reserved.test(name)
    && !/[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(name), 'Nome de projeto inválido no ZIP.');
}

function assetKind(file: string) {
  const ext = path.extname(file).slice(1);
  check(/^[a-f0-9]{24}\.[a-z0-9]{2,5}$/.test(file) && Object.hasOwn(ASSET_EXTS, ext), 'Asset inválido no ZIP.');
  return ASSET_EXTS[ext]!.kind;
}

function references(project: Project) {
  check(project?.formatVersion === 1 && Array.isArray(project.assets), 'Projeto inválido no ZIP.');
  const files = new Set<string>();
  for (const asset of project.assets) {
    check(typeof asset?.file === 'string' && assetKind(asset.file) === asset.kind, 'Tipo de asset inválido no ZIP.');
    files.add(asset.file);
  }
  check(files.size < MAX_ENTRIES, 'Entradas demais no ZIP.');
  return files;
}

function readLimited(file: string, limit: number) {
  const stat = fs.lstatSync(file);
  check(stat.isFile() && stat.size <= limit, 'Arquivo inválido ou grande demais para o pacote.');
  const fd = fs.openSync(file, 'r');
  try {
    const bytes = Buffer.allocUnsafe(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.readSync(fd, bytes, offset, bytes.length - offset, offset);
      check(count > 0);
      offset += count;
    }
    check(fs.fstatSync(fd).size === bytes.length);
    return bytes;
  } finally {
    fs.closeSync(fd);
  }
}

export function writePackage(file: string, projectName: string, project: Project, assetPath: (file: string) => string) {
  checkName(projectName);
  check(path.extname(file).toLowerCase() === '.zip', 'Escolha um arquivo .zip.');
  const json = Buffer.from(JSON.stringify(project));
  check(json.length <= MAX_PROJECT_BYTES, 'Projeto grande demais para o pacote.');
  const entries: Zippable = { [projectName + '.feng']: json };
  let remaining = MAX_TOTAL - json.length;
  for (const name of references(project)) {
    const bytes = readLimited(assetPath(name), Math.min(remaining, MAX_ASSET_BYTES));
    remaining -= bytes.length;
    entries['assets/' + name] = [bytes, { level: 0 }];
  }
  const zip = zipSync(entries);
  check(zip.length <= MAX_ZIP, 'Pacote grande demais.');
  const tmp = path.join(path.dirname(file), randomUUID() + '.tmp');
  const fd = fs.openSync(tmp, 'wx');
  try {
    try {
      fs.writeFileSync(fd, zip);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// Subconjunto emitido por zipSync: ZIP32, arquivos regulares, sem extras, comentários
// ou descritores. Conferir diretório central e cabeçalhos locais antes de usar cada entrada.
function* entries(zip: Buffer) {
  const end = zip.length - 22;
  check(end >= 0 && zip.readUInt32LE(end) === 0x06054b50 && zip.readUInt16LE(end + 20) === 0);
  const count = zip.readUInt16LE(end + 10);
  check(count > 0 && count <= MAX_ENTRIES, 'Quantidade inválida de entradas no ZIP.');
  check(zip.readUInt32LE(end + 4) === 0 && zip.readUInt16LE(end + 8) === count);
  const central = zip.readUInt32LE(end + 16);
  check(central + zip.readUInt32LE(end + 12) === end);
  let cursor = central;
  let local = 0;
  let remaining = MAX_TOTAL;
  const seen = new Set<string>();
  for (let i = 0; i < count; i++) {
    check(cursor + 46 <= end && zip.readUInt32LE(cursor) === 0x02014b50);
    const flags = zip.readUInt16LE(cursor + 8);
    const method = zip.readUInt16LE(cursor + 10);
    const compressed = zip.readUInt32LE(cursor + 20);
    const size = zip.readUInt32LE(cursor + 24);
    const length = zip.readUInt16LE(cursor + 28);
    const attrs = zip.readUInt32LE(cursor + 38);
    const type = attrs >>> 28;
    check((type === 0 || type === 8) && !(attrs & 0x410), 'Links e diretórios não são permitidos no ZIP.');
    check((flags & ~0x806) === 0 && (method === 0 || method === 8));
    check(zip.readUInt32LE(cursor + 30) === 0 && zip.readUInt16LE(cursor + 34) === 0);
    check(zip.readUInt32LE(cursor + 42) === local && cursor + 46 + length <= end);
    const start = local + 30 + length;
    check(start + compressed <= central && zip.readUInt32LE(local) === 0x04034b50);
    check(zip.readUInt16LE(local + 28) === 0 && zip.subarray(local + 4, local + 28).equals(zip.subarray(cursor + 6, cursor + 30)));
    const raw = zip.subarray(cursor + 46, cursor + 46 + length);
    check(raw.equals(zip.subarray(local + 30, start)));
    const name = utf8.decode(raw);
    const key = name.normalize('NFC').toUpperCase();
    check(!seen.has(key), 'Entrada duplicada no ZIP.');
    seen.add(key);
    const asset = name.startsWith('assets/');
    if (asset) assetKind(name.slice(7));
    else {
      check(name.endsWith('.feng'));
      checkName(name.slice(0, -5));
    }
    check(size <= Math.min(remaining, asset ? MAX_ASSET_BYTES : MAX_PROJECT_BYTES), 'Pacote grande demais.');
    const input = zip.subarray(start, start + compressed);
    // O limite do zlib interrompe a expansão mesmo se o tamanho declarado for falso.
    const bytes = method === 0 ? input : inflateRawSync(input, { maxOutputLength: Math.max(1, size) });
    check(bytes.length === size && crc32(bytes) === zip.readUInt32LE(cursor + 16), 'Entrada corrompida no ZIP.');
    remaining -= bytes.length;
    yield { name, bytes };
    cursor += 46 + length;
    local = start + compressed;
  }
  check(cursor === end && local === central);
}

export function readPackage(file: string) {
  const assets = new Map<string, Buffer>();
  let project: Project | undefined;
  let name = '';
  for (const entry of entries(readLimited(file, MAX_ZIP))) {
    if (entry.name.startsWith('assets/')) assets.set(entry.name.slice(7), entry.bytes);
    else {
      check(!name, 'O pacote deve conter apenas um projeto.');
      name = entry.name.slice(0, -5);
      project = JSON.parse(utf8.decode(entry.bytes));
    }
  }
  check(project, 'Projeto ausente no ZIP.');
  const expected = references(project);
  check(expected.size === assets.size && [...expected].every(f => assets.has(f)), 'Assets ausentes ou extras no ZIP.');
  return { name, project, assets };
}
