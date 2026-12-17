'use strict'
// Gera o .pack de uma edição: índice JSON seguido dos blocos de 256 KiB em brotli.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const zlib = require('node:zlib')
const { promisify } = require('node:util')
const { BLOCK, checkIndex } = require('../launcher/patch.cjs')
const compress = promisify(zlib.brotliCompress)
const WINDOW = 8

async function write(dir, output, product, version) {
  const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
    .map(entry => path.join(entry.parentPath, entry.name)).sort()
  const parts = []
  const known = new Map()
  const index = { product, version, block: BLOCK, files: [] }
  let offset = 0
  for (const file of files) {
    const data = fs.readFileSync(file)
    const blocks = []
    const pending = []
    for (let i = 0; i < data.length; i += BLOCK) {
      const block = data.subarray(i, i + BLOCK)
      const hash = crypto.createHash('sha256').update(block).digest('base64')
      pending.push({ hash, block: known.has(hash) ? null : block })
      if (!known.has(hash)) known.set(hash, null)
    }
    // Poucas compressões por vez. Todas juntas (o .exe de 250 MB dá ~960) esgotavam a memória e o node morria calado.
    const jobs = pending.filter(item => item.block)
    let next = 0
    const start = () => {
      const job = jobs[next++]
      if (job) job.data = compress(job.block, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } })
    }
    for (let k = 0; k < WINDOW; k++) start()
    for (const item of pending) {
      const { hash } = item
      if (item.block) {
        const bytes = await item.data
        start()
        known.set(hash, [hash, offset, bytes.length])
        parts.push(bytes)
        offset += bytes.length
      }
      blocks.push(known.get(hash))
    }
    index.files.push({
      path: path.relative(dir, file).replaceAll('\\', '/'), size: data.length,
      sha512: crypto.createHash('sha512').update(data).digest('base64'), blocks
    })
  }
  const head = Buffer.from(JSON.stringify(index))
  const handle = fs.openSync(output, 'w')
  try {
    for (const part of [head, ...parts]) fs.writeSync(handle, part)
  } finally { fs.closeSync(handle) }
  return read(output, head.length)
}

// Reabre o pacote do disco e confere que ele reconstrói todos os arquivos.
function read(file, indexSize) {
  const data = fs.readFileSync(file)
  const head = data.subarray(0, indexSize)
  const index = JSON.parse(head)
  checkIndex(index, { product: index.product, version: index.version, pack: { size: data.length, indexSize } })
  for (const { path: name, size, sha512, blocks } of index.files) {
    const content = Buffer.concat(blocks.map(([hash, offset, length]) => {
      const block = zlib.brotliDecompressSync(data.subarray(indexSize + offset, indexSize + offset + length))
      if (crypto.createHash('sha256').update(block).digest('base64') !== hash) throw Error('Bloco incorreto: ' + name)
      return block
    }))
    if (content.length !== size || crypto.createHash('sha512').update(content).digest('base64') !== sha512) {
      throw Error('Pacote não reconstrói ' + name)
    }
  }
  return {
    name: path.basename(file), size: data.length, indexSize,
    indexSha512: crypto.createHash('sha512').update(head).digest('base64')
  }
}

module.exports = { write, read }
