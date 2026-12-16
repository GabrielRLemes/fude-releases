'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const patch = require('./patch.cjs');
const pack = require('../scripts/pacote.cjs');
const windows = require('./windows.cjs');

const EXE = 'Fude VN Engine.exe';
const journalOf = root => path.join(root, 'dados', 'atualizacao.json');
function tree(dir, files) {
  for (const [name, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), data);
  }
}
function read(dir) {
  return Object.fromEntries(fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile())
    .map(e => path.join(e.parentPath, e.name)).sort().map(f => [path.relative(dir, f), fs.readFileSync(f).toString('base64')]));
}

async function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fude patch ç-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const [old, next] = ['antiga', 'nova'].map(name => path.join(root, name));
  const exe = randomBytes(patch.BLOCK * 5 + 123);
  const changed = Buffer.from(exe);
  changed.write('0.25.0', patch.BLOCK * 3 + 10);
  const same = randomBytes(patch.BLOCK * 2);
  tree(old, { [EXE]: exe, 'resources/app.asar': randomBytes(90000), 'locales/pt-BR.pak': same, 'Uninstall Fude VN Engine.exe': 'u' });
  tree(next, { [EXE]: changed, 'resources/app.asar': randomBytes(patch.BLOCK + 50), 'resources/novo.txt': 'novo', 'vazio.txt': '', 'locales/pt-BR.pak': same });
  const file = path.join(root, 'Fude-VN-Engine-Lite-0.25.0.pack');
  const info = await pack.write(next, file, 'app-lite', '0.25.0');
  const asset = { product: 'app-lite', version: '0.25.0', pack: info };
  const data = fs.readFileSync(file);
  const index = patch.checkIndex(JSON.parse(data.subarray(0, info.indexSize)), asset);
  const range = async (offset, length) => data.subarray(info.indexSize + offset, info.indexSize + offset + length);
  return { root, old, next, index, asset, range, journal: journalOf(root), before: read(old) };
}

test('baixa só os blocos diferentes e deixa a instalação igual à versão nova', async t => {
  const f = await fixture(t);
  const todo = await patch.plan(f.index, f.old);
  assert.deepEqual(todo.files.map(file => file.path), ['resources/app.asar', 'resources/novo.txt', 'vazio.txt', EXE]);
  assert.equal(todo.files.at(-1).missing.size, 1);
  assert.ok(todo.bytes < patch.BLOCK * 2.3);
  const progress = [];
  await patch.build(todo, f.old, f.journal, async (offset, length, report) => { report(length); return f.range(offset, length); }, undefined, (...args) => progress.push(args));
  assert.deepEqual(progress.at(-1), [todo.bytes, todo.bytes]);
  let confirmed = false;
  await patch.apply(todo, f.old, f.journal, async () => { confirmed = fs.existsSync(path.join(f.old, todo.work, 'old', EXE)); });
  assert.ok(confirmed, 'os arquivos antigos só saem depois da conferência');
  assert.deepEqual(read(f.old), { ...read(f.next), 'Uninstall Fude VN Engine.exe': Buffer.from('u').toString('base64') });
  assert.ok(!fs.existsSync(f.journal));
  assert.equal((await patch.plan(f.index, f.old)).files.length, 0);
});

test('falha na conferência devolve a versão antiga inteira', async t => {
  const f = await fixture(t);
  const todo = await patch.plan(f.index, f.old);
  await patch.build(todo, f.old, f.journal, f.range);
  await assert.rejects(patch.apply(todo, f.old, f.journal, async () => { throw new Error('versão errada'); }), /versão errada/);
  assert.deepEqual(read(f.old), f.before);
  assert.ok(!fs.existsSync(f.journal));
});

test('queda no meio da troca é desfeita em qualquer ponto', async t => {
  for (let stop = 0; stop <= 7; stop++) {
    const f = await fixture(t);
    const todo = await patch.plan(f.index, f.old);
    await patch.build(todo, f.old, f.journal, f.range);
    // Repete os passos de apply() à mão e para no meio, como numa queda de energia.
    const work = path.join(f.old, todo.work);
    const steps = todo.files.flatMap(file => [
      ...(file.existed ? [[path.join(f.old, file.path), path.join(work, 'old', file.path)]] : []),
      [path.join(work, 'new', file.path), path.join(f.old, file.path)],
    ]);
    fs.mkdirSync(path.dirname(f.journal), { recursive: true });
    fs.writeFileSync(f.journal, JSON.stringify({ dir: f.old, work: todo.work, files: todo.files.map(({ path: name, existed }) => ({ path: name, existed })) }));
    for (const [from, to] of steps.slice(0, stop)) {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.renameSync(from, to);
    }
    assert.equal(await patch.recover(f.journal), true);
    assert.deepEqual(read(f.old), f.before, 'parou no passo ' + stop);
    assert.equal(await patch.recover(f.journal), false);
  }
});

test('diário velho não apaga uma instalação refeita por fora', async t => {
  const f = await fixture(t);
  fs.mkdirSync(path.dirname(f.journal), { recursive: true });
  fs.writeFileSync(f.journal, JSON.stringify({ dir: f.old, work: '.fude-update-0123456789abcdef', files: [{ path: 'resources/app.asar', existed: false }] }));
  await patch.recover(f.journal);
  assert.deepEqual(read(f.old), f.before);
});

test('bloco trocado, cancelamento e índice malicioso não tocam na instalação', async t => {
  const f = await fixture(t);
  const todo = await patch.plan(f.index, f.old);
  await assert.rejects(patch.build(todo, f.old, f.journal, async (_, length) => Buffer.alloc(length)));
  await assert.rejects(patch.build(todo, f.old, f.journal, f.range, AbortSignal.abort()), /abort/i);
  tree(f.old, { '.fude-update/meu.txt': 'do usuário' });
  await patch.recover(f.journal);
  assert.ok(fs.existsSync(path.join(f.old, '.fude-update/meu.txt')), 'pasta alheia fica');
  fs.rmSync(path.join(f.old, '.fude-update'), { recursive: true });
  assert.deepEqual(read(f.old), f.before);
  for (const name of ['../fora.txt', 'C:/a', 'a/../b', '/a', 'a\\b', '.fude-update/new/x', 'a:b', 'a./b', 'resources/app.asar']) {
    const bad = structuredClone(f.index);
    bad.files.push({ ...bad.files[0], path: name });
    assert.throws(() => patch.checkIndex(bad, f.asset), /inválido/, name);
  }
  assert.throws(() => patch.checkIndex({ ...f.index, version: '0.24.0' }, f.asset), /inválido/);
});

test('pasta de instalação: subpasta própria, vazia, local e fora do launcher', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fude pasta-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.equal(windows.targetFolder('D:\\'), 'D:\\Fude VN Engine');
  assert.equal(windows.targetFolder('D:\\Jogos\\fude vn engine\\'), 'D:\\Jogos\\fude vn engine');
  const dir = windows.targetFolder(root);
  assert.equal(await windows.checkFolder(dir), dir);
  assert.deepEqual(fs.readdirSync(root), []);
  tree(dir, { 'foto.png': 'x' });
  await assert.rejects(windows.checkFolder(dir), error => error.folder && /já tem arquivos/.test(error.message));
  await assert.rejects(windows.checkFolder('\\\\servidor\\x\\Fude VN Engine'), /disco deste computador/);
  await assert.rejects(windows.checkFolder(path.join(root, 'app', 'Fude VN Engine'), path.join(root, 'app')), /fora da pasta do launcher/);
});

test('instalador recebe a pasta por último e sem aspas', async () => {
  const calls = [];
  let found = { kind: 'none' };
  let exe = 'D:\\Meus Jogos\\Fude VN Engine\\Fude VN Engine.exe';
  const system = {
    detect: async () => found, running: async () => false,
    run: async (...args) => { calls.push(args); found = { kind: 'ok', version: '0.25.0', edition: 'lite', exe }; },
  };
  await windows.install('x.exe', { product: 'app-lite', version: '0.25.0' }, { kind: 'none' }, 'D:\\Meus Jogos\\Fude VN Engine', system);
  assert.deepEqual(calls[0][1], ['/S', '/D=D:\\Meus Jogos\\Fude VN Engine']);
  assert.equal(calls[0][2].windowsVerbatimArguments, true);
  found = { kind: 'none' };
  exe = 'C:\\outra\\Fude VN Engine.exe';
  await assert.rejects(windows.install('x.exe', { product: 'app-lite', version: '0.25.0' }, { kind: 'none' }, 'D:\\Meus Jogos\\Fude VN Engine', system), /outra pasta/);
});

test('backup preso para a recuperação sem perder o diário', async t => {
  const f = await fixture(t);
  const todo = await patch.plan(f.index, f.old);
  await patch.build(todo, f.old, f.journal, f.range);
  const original = fs.promises.lstat;
  t.after(() => { fs.promises.lstat = original; });
  await assert.rejects(patch.apply(todo, f.old, f.journal, async () => {
    fs.promises.lstat = async () => { throw Object.assign(new Error('preso'), { code: 'EPERM' }); };
    throw new Error('versão errada');
  }), /preso/);
  assert.ok(fs.existsSync(f.journal));
  fs.promises.lstat = original;
  await patch.recover(f.journal);
  assert.deepEqual(read(f.old), f.before);
});
