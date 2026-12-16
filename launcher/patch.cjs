'use strict';
// Atualização por blocos: compara a instalação com o índice assinado da versão nova,
// baixa só os blocos diferentes e troca os arquivos com volta garantida.
const { createHash, randomBytes } = require('node:crypto');
const { brotliDecompressSync } = require('node:zlib');
const { setTimeout: delay } = require('node:timers/promises');
// No Electron, o fs comum trata app.asar como pasta.
const fs = (process.versions.electron ? require('original-fs') : require('node:fs')).promises;
const path = require('node:path');

const BLOCK = 256 * 1024;
const RANGE = 8 * 1024 ** 2;
const GAP = 64 * 1024;
const EXE = 'Fude VN Engine.exe';
// Cada tentativa usa uma pasta só dela, anotada no diário: nunca apagamos uma pasta que não criamos.
const WORK = /^\.fude-update-[0-9a-f]{16}$/;
const sha256 = data => createHash('sha256').update(data).digest('base64');

function safePath(name) {
  if (typeof name !== 'string' || name.length > 200 || !/^[\w .()+-]+(?:\/[\w .()+-]+)*$/.test(name)
      || name.split('/').some(part => /^\.|[. ]$/.test(part))) throw new Error('Caminho inválido na atualização.');
  return name;
}

function checkIndex(index, asset) {
  const limit = asset.pack.size - asset.pack.indexSize;
  const fail = () => { throw new Error('Índice da atualização inválido.'); };
  if (index?.product !== asset.product || index.version !== asset.version || index.block !== BLOCK
      || !Array.isArray(index.files) || !index.files.length || index.files.length > 2000) fail();
  const names = new Set();
  for (const file of index.files) {
    const name = safePath(file?.path).toLowerCase();
    if (names.has(name) || !Number.isSafeInteger(file.size) || file.size < 0 || file.size > 1024 ** 3
        || !/^[a-zA-Z0-9+/]{86}==$/.test(file.sha512)
        || !Array.isArray(file.blocks) || file.blocks.length !== Math.ceil(file.size / BLOCK)) fail();
    names.add(name);
    for (const [hash, offset, length] of file.blocks) {
      if (!/^[a-zA-Z0-9+/]{43}=$/.test(hash) || !Number.isSafeInteger(offset) || offset < 0
          || !Number.isSafeInteger(length) || length < 1 || offset + length > limit) fail();
    }
  }
  if (!names.has(EXE.toLowerCase()) || !names.has('resources/app.asar')) fail();
  return index;
}

async function readBlocks(file, visit) {
  let handle;
  try { handle = await fs.open(file, 'r'); } catch (error) {
    if (error.code === 'ENOENT') return -1;
    throw error;
  }
  try {
    const buffer = Buffer.allocUnsafe(BLOCK);
    for (let i = 0; ; i++) {
      let used = 0;
      while (used < BLOCK) {
        const { bytesRead } = await handle.read(buffer, used, BLOCK - used, i * BLOCK + used);
        if (!bytesRead) break;
        used += bytesRead;
      }
      if (used) await visit(buffer.subarray(0, used), i);
      if (used < BLOCK) return i * BLOCK + used;
    }
  } finally { await handle.close(); }
}

// Diz quais arquivos mudam e quais trechos do pacote precisam ser baixados.
async function plan(index, dir, signal) {
  const files = [];
  const wanted = new Map();
  for (const file of index.files) {
    const missing = new Set(file.blocks.keys());
    const size = await readBlocks(path.join(dir, file.path), (data, i) => {
      signal?.throwIfAborted();
      if (i < file.blocks.length && sha256(data) === file.blocks[i][0]) missing.delete(i);
    });
    if (!missing.size && size === file.size) continue;
    files.push({ ...file, missing, existed: size >= 0 });
    for (const i of missing) wanted.set(file.blocks[i][1], file.blocks[i][2]);
  }
  // O executável é trocado por último: ele decide a versão instalada.
  files.sort((a, b) => (a.path === EXE) - (b.path === EXE));
  const ranges = [];
  for (const [offset, length] of [...wanted].sort((a, b) => a[0] - b[0])) {
    const last = ranges.at(-1);
    if (last && offset <= last.offset + last.length + GAP && offset + length - last.offset <= RANGE) {
      last.length = Math.max(last.length, offset + length - last.offset);
    } else ranges.push({ offset, length });
  }
  return { files, ranges, bytes: ranges.reduce((sum, range) => sum + range.length, 0) };
}

// Monta os arquivos novos ao lado da instalação e confere cada um por inteiro.
async function build(todo, dir, journal, fetchRange, signal, progress) {
  await recover(journal); // nunca perder o diário de uma tentativa anterior
  todo.work = '.fude-update-' + randomBytes(8).toString('hex');
  const work = path.join(dir, todo.work);
  await record(journal, { dir, work: todo.work, files: [] });
  await fs.mkdir(work);
  const targets = new Map();
  const handles = [];
  try {
    for (const file of todo.files) {
      const output = path.join(work, 'new', file.path);
      await fs.mkdir(path.dirname(output), { recursive: true });
      const handle = await fs.open(output, 'wx');
      handles.push(handle);
      if (file.existed) {
        await readBlocks(path.join(dir, file.path), async (data, i) => {
          signal?.throwIfAborted();
          if (i < file.blocks.length && !file.missing.has(i)) await handle.write(data, 0, data.length, i * BLOCK);
        });
      }
      for (const i of file.missing) {
        const [hash, offset, length] = file.blocks[i];
        const size = Math.min(BLOCK, file.size - i * BLOCK);
        if (!targets.has(offset)) targets.set(offset, []);
        targets.get(offset).push({ handle, hash, length, size, position: i * BLOCK });
      }
    }
    let done = 0;
    for (const range of todo.ranges) {
      const data = await fetchRange(range.offset, range.length, received => progress?.(done + received, todo.bytes));
      done += range.length;
      for (const [offset, uses] of targets) {
        if (offset < range.offset || offset >= range.offset + range.length) continue;
        for (const use of uses) {
          const start = offset - range.offset;
          const block = brotliDecompressSync(data.subarray(start, start + use.length), { maxOutputLength: BLOCK });
          if (block.length !== use.size || sha256(block) !== use.hash) throw new Error('Bloco baixado incorreto.');
          await use.handle.write(block, 0, block.length, use.position);
        }
        targets.delete(offset);
      }
    }
    if (targets.size) throw new Error('Faltaram blocos na atualização.');
    for (const handle of handles) await handle.sync();
  } finally {
    for (const handle of handles) await handle.close().catch(() => {});
  }
  for (const file of todo.files) {
    signal?.throwIfAborted();
    const hash = createHash('sha512');
    const size = await readBlocks(path.join(work, 'new', file.path), data => { hash.update(data); });
    if (size !== file.size || hash.digest('base64') !== file.sha512) throw new Error('Arquivo novo não confere: ' + file.path);
  }
  signal?.throwIfAborted();
}

async function record(journal, data) {
  await fs.mkdir(path.dirname(journal), { recursive: true });
  const handle = await fs.open(journal, 'w');
  try {
    await handle.writeFile(JSON.stringify(data));
    await handle.sync();
  } finally { await handle.close(); }
}

async function move(from, to) {
  await fs.mkdir(path.dirname(to), { recursive: true });
  for (let i = 0; ; i++) {
    try { return await fs.rename(from, to); } catch (error) {
      // Antivírus costuma segurar o arquivo por instantes.
      if (i >= 8 || !['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw error;
      await delay(250);
    }
  }
}
// Só "não existe" conta como ausência; um arquivo preso pelo antivírus precisa parar a recuperação.
const exists = file => fs.lstat(file).then(() => true, error => {
  if (error.code === 'ENOENT') return false;
  throw error;
});

// Desfaz uma troca interrompida. Sem diário, não há nada a fazer.
async function recover(journal) {
  let data;
  try { data = JSON.parse(await fs.readFile(journal, 'utf8')); } catch (error) {
    if (error.code === 'ENOENT') return false;
    // O diário só é usado depois de gravado por inteiro; um arquivo quebrado é de antes da troca.
    if (error instanceof SyntaxError) { await fs.rm(journal, { force: true }); return false; }
    throw error;
  }
  if (!/^[a-z]:\\/i.test(data.dir) || !WORK.test(data.work) || !Array.isArray(data.files)) throw new Error('Diário de atualização inválido.');
  const work = path.join(data.dir, data.work);
  if (await exists(work)) {
    for (const { path: name, existed } of [...data.files].reverse()) {
      const target = path.join(data.dir, safePath(name));
      const old = path.join(work, 'old', name);
      if (existed ? await exists(old) : !(await exists(path.join(work, 'new', name)))) {
        await fs.rm(target, { force: true, maxRetries: 5, retryDelay: 200 });
        if (existed) await move(old, target);
      }
    }
  }
  await fs.rm(journal, { force: true });
  await fs.rm(work, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  return true;
}

// Troca os arquivos; `confirm` valida a instalação nova antes de jogar fora a antiga.
async function apply(todo, dir, journal, confirm) {
  const work = path.join(dir, todo.work);
  const files = todo.files.map(({ path: name, existed }) => ({ path: name, existed }));
  await record(journal, { dir, work: todo.work, files });
  try {
    for (const { path: name, existed } of files) {
      if (existed) await move(path.join(dir, name), path.join(work, 'old', name));
      await move(path.join(work, 'new', name), path.join(dir, name));
    }
    await confirm();
  } catch (error) {
    await recover(journal);
    throw error;
  }
  await fs.rm(journal, { force: true });
  await fs.rm(work, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
}

module.exports = { BLOCK, checkIndex, plan, build, apply, recover };
