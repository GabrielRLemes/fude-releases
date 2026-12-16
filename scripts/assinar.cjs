'use strict'

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const pack = require('./pacote.cjs')

const root = path.resolve(__dirname, '..')
const privatePath = path.join(process.env.USERPROFILE, '.fude', 'release-key')
const publicPath = path.join(root, 'launcher', 'public-key.json')
const output = path.join(root, 'release')
const embedded = path.join(root, 'launcher', 'embedded')

function loadKey(init) {
  if (!fs.existsSync(privatePath)) {
    if (!init || fs.existsSync(publicPath) || fs.existsSync(path.join(output, 'manifest.sig'))) {
      throw Error('Chave de release ausente. Restaure a chave original do backup.')
    }
    fs.mkdirSync(path.dirname(privatePath), { recursive: true, mode: 0o700 })
    const { privateKey } = crypto.generateKeyPairSync('ed25519')
    fs.writeFileSync(privatePath, privateKey.export({ type: 'pkcs8', format: 'pem' }),
      { flag: 'wx', mode: 0o600 })
    console.log('Guarde um backup seguro da chave de release fora do projeto.')
  }
  const key = crypto.createPrivateKey(fs.readFileSync(privatePath))
  if (key.asymmetricKeyType !== 'ed25519') throw Error('Esperava chave Ed25519.')
  const pem = crypto.createPublicKey(key).export({ type: 'spki', format: 'pem' })
  if (init && !fs.existsSync(publicPath)) {
    fs.writeFileSync(publicPath, JSON.stringify(pem) + '\n', { flag: 'wx' })
  }
  if (JSON.parse(fs.readFileSync(publicPath, 'utf8')) !== pem) {
    throw Error('A chave de release não corresponde à chave pública do launcher.')
  }
  return key
}

const action = process.argv[2]
const key = loadKey(action === 'init')
if (action === 'init') process.exit(0)

const { version } = require('../engine/package.json')
const { version: launcher } = require('../launcher/package.json')
for (const v of [version, launcher]) {
  if (!/^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/.test(v)) throw Error('Use versões estáveis x.y.z.')
}
const files = {
  'app-full': `engine/release/full/Fude-VN-Engine-Setup-${version}.exe`,
  'app-lite': `engine/release/lite/Fude-VN-Engine-Lite-Setup-${version}.exe`,
  launcher: `launcher/release/Fude-Launcher-Setup-${launcher}.exe`
}

const packs = {
  'app-full': { dir: 'engine/release/full/win-unpacked', file: `release/Fude-VN-Engine-${version}.pack` },
  'app-lite': { dir: 'engine/release/lite/win-unpacked', file: `release/Fude-VN-Engine-Lite-${version}.pack` }
}

async function asset(product, file = path.join(root, files[product])) {
  const hash = crypto.createHash('sha512')
  let size = 0
  for await (const chunk of fs.createReadStream(file)) {
    size += chunk.length
    hash.update(chunk)
  }
  if (!size || size > 2 ** 30) throw Error('Tamanho inválido: ' + file)
  return {
    product, version: product === 'launcher' ? launcher : version,
    name: path.basename(file), size, sha512: hash.digest('base64')
  }
}

function writeSigned(base, data) {
  const bytes = Buffer.from(JSON.stringify(data, null, 2) + '\n')
  if (bytes.length > 64 * 1024) throw Error('Metadados excedem 64 KiB.')
  fs.mkdirSync(path.dirname(base), { recursive: true })
  fs.writeFileSync(base + '.json', bytes)
  fs.writeFileSync(base + '.sig', crypto.sign(null, bytes, key))
}

function readSigned(base) {
  const bytes = fs.readFileSync(base + '.json')
  if (!crypto.verify(null, bytes, crypto.createPublicKey(key), fs.readFileSync(base + '.sig'))) {
    throw Error('Assinatura inválida: ' + base)
  }
  return JSON.parse(bytes)
}

async function run() {
  const offline = path.join(embedded, 'embedded')
  const manifest = path.join(output, 'manifest')
  if (action === 'embedded') {
    fs.mkdirSync(embedded, { recursive: true })
    const filename = path.basename(files['app-lite'])
    for (const entry of fs.readdirSync(embedded)) {
      if (/^Fude-VN-Engine-Lite-Setup-\d+\.\d+\.\d+\.exe$/.test(entry) && entry !== filename) {
        fs.unlinkSync(path.join(embedded, entry))
      } else if (![filename, 'embedded.json', 'embedded.sig'].includes(entry)) {
        throw Error('Arquivo inesperado no pacote offline: ' + entry)
      }
    }
    const target = path.join(embedded, filename)
    fs.copyFileSync(path.join(root, files['app-lite']), target)
    writeSigned(offline, await asset('app-lite', target))
    return
  }
  const assets = {}
  for (const product of Object.keys(files)) assets[product] = await asset(product)
  fs.mkdirSync(output, { recursive: true })
  for (const [product, { dir, file }] of Object.entries(packs)) {
    const target = path.join(root, file)
    assets[product].pack = action === 'manifest'
      ? await pack.write(path.join(root, dir), target, product, version)
      : pack.read(target, readSigned(manifest).assets[product].pack.indexSize)
  }
  const tag = 'v' + version
  const { deepStrictEqual } = require('node:assert')
  if (action === 'manifest') {
    const { pack: _, ...lite } = assets['app-lite']
    deepStrictEqual(readSigned(offline), lite, 'A lite mudou desde o preparo offline.')
    const notes = process.env.FUDE_NOTES || `Fude VN Engine ${version} e Fude Launcher ${launcher}.`
    writeSigned(manifest, { tag, notes, publishedAt: new Date().toISOString(), assets })
  } else if (action !== 'check') throw Error('Use init, embedded, manifest ou check.')
  const saved = readSigned(manifest)
  deepStrictEqual(saved.tag, tag)
  deepStrictEqual(saved.assets, assets, 'Instaladores alterados após assinatura. Refaça a distribuição.')
  if (action === 'check') {
    console.log(JSON.stringify({ tag, files: [...Object.values(files), ...Object.values(packs).map(item => item.file), 'release/manifest.json', 'release/manifest.sig'] }))
  }
}

run().catch(error => { console.error(error.message); process.exitCode = 1 })
