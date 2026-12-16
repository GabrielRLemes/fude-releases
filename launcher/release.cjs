'use strict';

const { createHash, verify } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { checkIndex } = require('./patch.cjs');
const publicKey = require('./public-key.json');

const repo = 'GabrielRLemes/fude-releases';
const hosts = new Set(['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']);
const web = (typeof __TEST_ORIGIN__ !== 'undefined' && __TEST_ORIGIN__) || 'https://github.com';
const metadataLimit = 64 * 1024;
const indexLimit = 4 * 1024 ** 2;
const versionPattern = /^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/;
const prefixes = {
  'app-full': 'Fude-VN-Engine-Setup-',
  'app-lite': 'Fude-VN-Engine-Lite-Setup-',
  launcher: 'Fude-Launcher-Setup-',
};
// Só os objetos validados do manifesto remoto ganham uma URL de download.
const urls = new WeakMap();

function compareVersions(a, b) {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  if (!versionPattern.test(a) || !versionPattern.test(b)) throw new Error('Versão inválida.');
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}

function checkUrl(url) {
  if (url.username || url.password) throw new Error('Credenciais na URL.');
  if (typeof __TEST_ORIGIN__ !== 'undefined' && __TEST_ORIGIN__ && url.origin === __TEST_ORIGIN__) return;
  if (url.protocol !== 'https:' || url.port || !hosts.has(url.hostname)) {
    throw new Error('Destino de download não autorizado.');
  }
}

async function* receive(address, limit, signal, exact = false, progress, range) {
  // Conexões lentas precisam de horas para o instalador; resposta parada cai antes, no limite do próprio fetch.
  const timeout = AbortSignal.timeout(exact ? 3 * 60 * 60 * 1000 : 15000);
  const stop = signal ? AbortSignal.any([timeout, signal]) : timeout;
  let url = new URL(address);
  for (let redirects = 0; ; redirects++) {
    checkUrl(url);
    const response = await fetch(url, {
      redirect: 'manual', signal: stop, credentials: 'omit',
      headers: {
        'User-Agent': 'Fude-Launcher', 'Accept-Encoding': 'identity',
        ...(range !== undefined && { Range: `bytes=${range}-${range + limit - 1}` }),
      },
    });
    if (response.status !== (range === undefined ? 200 : 206)) {
      await response.body?.cancel();
      const next = response.headers.get('location');
      if (!next || ![301, 302, 303, 307, 308].includes(response.status)) {
        if (response.status === 404) throw new Error('Ainda não há versão publicada (ou o endereço mudou).');
        throw new Error([403, 429].includes(response.status)
          ? 'O GitHub limitou as consultas agora (HTTP ' + response.status + '). Tente de novo mais tarde.'
          : 'GitHub retornou HTTP ' + response.status + '.');
      }
      if (redirects >= 5) throw new Error('Mais de cinco redirecionamentos.');
      url = new URL(next, url);
      continue;
    }
    if (range !== undefined && !response.headers.get('content-range')?.startsWith(`bytes ${range}-${range + limit - 1}/`)) {
      await response.body?.cancel();
      throw new Error('Trecho recebido diferente do pedido.');
    }
    const length = response.headers.get('content-length');
    if (length !== null && (Number(length) > limit || (exact && Number(length) !== limit))) {
      await response.body?.cancel();
      throw new Error('Tamanho declarado inválido.');
    }
    let received = 0;
    for await (const chunk of response.body) {
      received += chunk.byteLength;
      if (received > limit) throw new Error('Download ultrapassou o limite.');
      progress?.(received, limit);
      yield chunk;
    }
    if (exact && received !== limit) throw new Error('Download incompleto.');
    return;
  }
}

async function bytes(address, limit, signal) {
  const chunks = [];
  for await (const chunk of receive(address, limit, signal)) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function signedJson(body, signature) {
  if (signature.length !== 64 || !verify(null, body, publicKey, signature)) {
    throw new Error('Assinatura do manifesto inválida.');
  }
  return JSON.parse(body.toString('utf8'));
}

function checkAsset(asset, product) {
  if (asset?.product !== product || typeof asset.version !== 'string' || !versionPattern.test(asset.version)
      || asset.name !== prefixes[product] + asset.version + '.exe'
      || !Number.isSafeInteger(asset.size) || asset.size < 1 || asset.size > 1024 ** 3
      || typeof asset.sha512 !== 'string' || !/^[a-zA-Z0-9+/]{86}==$/.test(asset.sha512)) {
    throw new Error('Dados inválidos do instalador ' + product + '.');
  }
  if (asset.pack !== undefined) {
    const { name, size, indexSize, indexSha512 } = asset.pack ?? {};
    if (product === 'launcher' || name !== prefixes[product].replace('Setup-', '') + asset.version + '.pack'
        || !Number.isSafeInteger(size) || size > 1024 ** 3 || !Number.isSafeInteger(indexSize)
        || indexSize < 1 || indexSize > indexLimit || indexSize >= size
        || typeof indexSha512 !== 'string' || !/^[a-zA-Z0-9+/]{86}==$/.test(indexSha512)) {
      throw new Error('Dados inválidos do pacote ' + product + '.');
    }
    Object.freeze(asset.pack);
  }
  return Object.freeze(asset);
}

async function latest(signal) {
  // Link direto do release: a API do GitHub aceita só 60 consultas por hora por rede.
  const body = await bytes(web + '/' + repo + '/releases/latest/download/manifest.json', metadataLimit, signal);
  // A tag ainda não é confiável aqui; ela só escolhe de onde vem a assinatura que valida o resto.
  const tag = JSON.parse(body.toString('utf8'))?.tag;
  if (typeof tag !== 'string' || !tag.startsWith('v') || !versionPattern.test(tag.slice(1))) {
    throw new Error('Tag de publicação inválida.');
  }
  const base = web + '/' + repo + '/releases/download/' + tag + '/';
  const manifest = signedJson(body, await bytes(base + 'manifest.sig', 64, signal));
  if (manifest?.tag !== tag || typeof manifest.notes !== 'string'
      || typeof manifest.publishedAt !== 'string' || !Number.isFinite(Date.parse(manifest.publishedAt))) {
    throw new Error('Manifesto incompatível com a publicação.');
  }
  for (const product of Object.keys(prefixes)) {
    const asset = checkAsset(manifest.assets?.[product], product);
    if (product !== 'launcher' && tag !== 'v' + asset.version) throw new Error('Versão divergente da tag.');
    urls.set(asset, base + asset.name);
    if (asset.pack) urls.set(asset.pack, base + asset.pack.name);
  }
  Object.freeze(manifest.assets);
  return Object.freeze(manifest);
}

function verifyEmbedded(dir) {
  const json = path.join(dir, 'embedded.json');
  const sig = path.join(dir, 'embedded.sig');
  if (fs.statSync(json).size > metadataLimit || fs.statSync(sig).size !== 64) {
    throw new Error('Metadados do instalador embutido inválidos.');
  }
  return checkAsset(signedJson(fs.readFileSync(json), fs.readFileSync(sig)), 'app-lite');
}

async function verifyFile(file, asset) {
  const hash = createHash('sha512');
  let size = 0;
  for await (const chunk of fs.createReadStream(file)) {
    size += chunk.length;
    if (size > asset.size) throw new Error('Instalador maior que o esperado.');
    hash.update(chunk);
  }
  if (size !== asset.size || hash.digest('base64') !== asset.sha512) {
    throw new Error('Tamanho ou SHA512 do instalador incorreto.');
  }
}

async function download(asset, dir, signal, onProgress) {
  const address = urls.get(asset);
  if (!address) throw new Error('Instalador sem manifesto assinado.');
  const file = path.join(dir, asset.name);
  const handle = await fs.promises.open(file, 'wx', 0o600);
  try {
    await pipeline(receive(address, asset.size, signal, true, onProgress), handle.createWriteStream(), { signal });
    await verifyFile(file, asset);
    signal?.throwIfAborted();
    return file;
  } catch (error) {
    // o stream ja pode ter fechado o handle; nada aqui pode esconder o erro original
    await handle.close().catch(() => {});
    await fs.promises.unlink(file).catch(() => {});
    throw error;
  }
}

async function range(pack, offset, length, signal, progress) {
  const address = urls.get(pack);
  if (!address) throw new Error('Pacote sem manifesto assinado.');
  const chunks = [];
  for await (const chunk of receive(address, length, signal, true, progress, offset)) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function packIndex(asset, cancel) {
  // Sem o índice, o instalador completo resolve; não vale prender a verificação por ele.
  const limit = AbortSignal.timeout(20000);
  const signal = cancel ? AbortSignal.any([cancel, limit]) : limit;
  const body = await range(asset.pack, 0, asset.pack.indexSize, signal);
  if (createHash('sha512').update(body).digest('base64') !== asset.pack.indexSha512) {
    throw new Error('SHA512 do índice incorreto.');
  }
  return checkIndex(JSON.parse(body.toString('utf8')), asset);
}

// Os blocos ficam logo depois do índice, dentro do mesmo arquivo.
function packRange(asset, signal) {
  return (offset, length, progress) => range(asset.pack, asset.pack.indexSize + offset, length, signal, progress);
}

function offer(manifest, detect) {
  if (!manifest) return null;
  if (detect.kind === 'none') return manifest.assets['app-lite'];
  if (detect.kind !== 'ok') return null;
  const asset = manifest.assets['app-' + detect.edition];
  return asset && compareVersions(asset.version, detect.version) > 0 ? asset : null;
}

module.exports = { latest, download, packIndex, packRange, verifyEmbedded, verifyFile, offer, compareVersions };
