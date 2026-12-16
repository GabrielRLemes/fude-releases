'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { compileFunction } = require('node:vm');
const { generateKeyPairSync, createHash, sign } = require('node:crypto');

// A chave descartável e a rede simulada ficam só no processo dos testes.
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const load = compileFunction(fs.readFileSync(path.join(__dirname, 'release.cjs'), 'utf8'), ['module', 'require', 'fetch']);
const binary = Buffer.from('installer');
const sha512 = createHash('sha512').update(binary).digest('base64');
const asset = (product, name, version = '0.6.0') => ({ product, version, name, sha512, size: binary.length });
const manifest = {
  tag: 'v0.6.0', notes: '<img>', publishedAt: '2026-12-14T00:00:00Z',
  assets: {
    'app-full': asset('app-full', 'Fude-VN-Engine-Setup-0.6.0.exe'),
    'app-lite': asset('app-lite', 'Fude-VN-Engine-Lite-Setup-0.6.0.exe'),
    launcher: asset('launcher', 'Fude-Launcher-Setup-1.0.0.exe', '1.0.0'),
  },
};
const json = value => Buffer.from(JSON.stringify(value));
const signature = body => sign(null, body, privateKey);
const api = 'https://github.com/GabrielRLemes/fude-releases/releases/latest/download/manifest.json';
const base = 'https://github.com/GabrielRLemes/fude-releases/releases/download/v0.6.0/';
const redirect = url => new Response(null, { status: 302, headers: { location: url } });

function fixture(overrides = {}) {
  const requests = [];
  const files = {
    [api]: json(manifest),
    [base + 'manifest.sig']: signature(json(manifest)),
    [base + manifest.assets['app-lite'].name]: binary,
    ...overrides,
  };
  const mod = {};
  load(mod, name => name === './public-key.json' ? publicKey : require(name), async (url, opts) => {
    requests.push(url.href);
    assert.equal(opts.redirect, 'manual');
    opts.signal.throwIfAborted();
    const value = files[url.href];
    assert.ok(value, 'URL inesperada: ' + url.href);
    return value instanceof Response ? value : new Response(value);
  });
  return { requests, ...mod.exports };
}

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fude-release-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('oferta preserva edição e exige versão maior', async () => {
  const { latest, offer, compareVersions } = fixture();
  const data = await latest();
  assert.equal(data.notes, '<img>');
  assert.ok(compareVersions('1.10.0', '1.9.9') > 0);
  assert.equal(offer(data, { kind: 'none' }).product, 'app-lite');
  assert.equal(offer(data, { kind: 'ambiguous' }), null);
  for (const edition of ['full', 'lite']) {
    const detect = { kind: 'ok', edition, version: '0.4.1' };
    assert.equal(offer(data, detect).product, 'app-' + edition);
    for (const version of ['0.6.0', '0.7.0']) assert.equal(offer(data, { ...detect, version }), null);
  }
});

test('valida todos os destinos antes de enviar requisição', async () => {
  const hop = 'https://objects.githubusercontent.com/path';
  for (const address of ['https://github.com.evil.invalid', 'http://github.com', 'https://github.com:8080', 'https://user@github.com']) {
    const f = fixture({ [api]: redirect(hop), [hop]: redirect(address) });
    await assert.rejects(f.latest(), /autorizado|Credenciais/);
    assert.deepEqual(f.requests, [api, hop]);
  }
});

test('aceita cinco saltos e recusa o sexto', async () => {
  const hop = n => 'https://release-assets.githubusercontent.com/' + n;
  const chain = n => Object.fromEntries(Array.from({ length: n }, (_, i) => [i ? hop(i) : api, redirect(hop(i + 1))]));
  await fixture({ ...chain(5), [hop(5)]: json(manifest) }).latest();
  await assert.rejects(fixture(chain(6)).latest(), /cinco/);
});

test('limites de manifesto e assinatura independem do Content-Length', async () => {
  for (const [url, limit] of [[api, 65536], [base + 'manifest.sig', 64]]) {
    await assert.rejects(fixture({ [url]: Buffer.alloc(limit + 1) }).latest(), /limite/);
  }
  await assert.rejects(fixture({ [api]: new Response('x', { headers: { 'Content-Length': '65537' } }) }).latest(), /declarado/);
});

test('manifesto com hash trocado junto com o binário falha antes do download', async () => {
  const bad = structuredClone(manifest);
  const replacement = Buffer.from('malicious');
  bad.assets['app-lite'].sha512 = createHash('sha512').update(replacement).digest('base64');
  const f = fixture({ [api]: json(bad), [base + bad.assets['app-lite'].name]: replacement });
  await assert.rejects(f.latest(), /Assinatura/);
  assert.equal(f.requests.length, 2);
});

test('recusa produto, nome, tamanho, versão e tag inválidos mesmo assinados', async () => {
  for (const change of [{ product: 'app-full' }, { name: '../a.exe' }, { size: 0 }, { size: 1024 ** 3 + 1 },
    { version: '0.6.1', name: 'Fude-VN-Engine-Lite-Setup-0.6.1.exe' }]) {
    const bad = structuredClone(manifest);
    Object.assign(bad.assets['app-lite'], change);
    await assert.rejects(fixture({ [api]: json(bad), [base + 'manifest.sig']: signature(json(bad)) }).latest(), /inválidos|divergente/);
  }
  await assert.rejects(fixture({ [api]: json({ ...manifest, tag: '../v0.6.0' }) }).latest(), /Tag/);
});

test('download exclusivo, progresso, recusa objeto sem validação', async t => {
  const dir = temp(t);
  const f = fixture();
  const lite = (await f.latest()).assets['app-lite'];
  const progress = [];
  const file = await f.download(lite, dir, undefined, (...args) => progress.push(args));
  assert.deepEqual(fs.readFileSync(file), binary);
  assert.deepEqual(progress.at(-1), [binary.length, binary.length]);
  await assert.rejects(f.download(lite, dir), { code: 'EEXIST' });
  await assert.rejects(f.download({ ...lite }, dir), /sem manifesto/);
});

test('remove parciais após cancelamento, truncamento, excesso e SHA512 incorreto', async t => {
  const dir = temp(t);
  for (const [payload, error] of [[binary, /abort/i], ['short', /incompleto/], ['oversized!', /limite/], ['malicious', /SHA512/]]) {
    const f = fixture({ [base + manifest.assets['app-lite'].name]: payload });
    const lite = (await f.latest()).assets['app-lite'];
    const controller = new AbortController();
    await assert.rejects(f.download(lite, dir, controller.signal, () => { if (payload === binary) controller.abort(); }), error);
    assert.deepEqual(fs.readdirSync(dir), []);
  }
});

test('offline verifica assinatura separada, exige lite e confere bytes locais', async t => {
  const dir = temp(t);
  const f = fixture();
  const lite = manifest.assets['app-lite'];
  const file = path.join(dir, lite.name);
  const body = path.join(dir, 'embedded.json');
  const sig = path.join(dir, 'embedded.sig');
  fs.writeFileSync(file, binary);
  fs.writeFileSync(body, json(lite));
  fs.writeFileSync(sig, signature(json(lite)));
  await f.verifyFile(file, f.verifyEmbedded(dir));
  fs.writeFileSync(file, 'malicious');
  await assert.rejects(f.verifyFile(file, lite), /SHA512/);
  fs.writeFileSync(body, json(manifest.assets['app-full']));
  assert.throws(() => f.verifyEmbedded(dir), /Assinatura/);
  fs.writeFileSync(sig, signature(fs.readFileSync(body)));
  assert.throws(() => f.verifyEmbedded(dir), /inválidos/);
  assert.deepEqual(f.requests, []);
});

test('pacote de blocos: trecho exato, índice assinado e nome fixo', async () => {
  const data = structuredClone(manifest);
  const body = Buffer.from('{}blocos');
  const name = 'Fude-VN-Engine-Lite-0.6.0.pack';
  data.assets['app-lite'].pack = { name, size: body.length, indexSize: 2, indexSha512: createHash('sha512').update('{}').digest('base64') };
  const files = extra => ({ [api]: json(data), [base + 'manifest.sig']: signature(json(data)), ...extra });
  const part = (text, range) => new Response(text, { status: 206, headers: { 'Content-Range': range } });
  let f = fixture(files({ [base + name]: part('locos', 'bytes 3-7/8') }));
  let lite = (await f.latest()).assets['app-lite'];
  assert.equal(String(await f.packRange(lite)(1, 5)), 'locos');
  f = fixture(files({ [base + name]: part('xx', 'bytes 0-1/8') }));
  await assert.rejects(f.packIndex((await f.latest()).assets['app-lite']), /SHA512 do índice/);
  f = fixture(files({ [base + name]: part('{}', 'bytes 4-5/8') }));
  await assert.rejects(f.packIndex((await f.latest()).assets['app-lite']), /Trecho/);
  f = fixture(files({ [base + name]: '{}' }));
  await assert.rejects(f.packIndex((await f.latest()).assets['app-lite']), /HTTP 200/);
  for (const change of [{ name: '../x.pack' }, { indexSize: 99 }, { indexSha512: 'x' }]) {
    const bad = structuredClone(data);
    Object.assign(bad.assets['app-lite'].pack, change);
    await assert.rejects(fixture({ [api]: json(bad), [base + 'manifest.sig']: signature(json(bad)) }).latest(), /inválidos do pacote/);
  }
});
