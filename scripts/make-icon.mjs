// Gera o ícone do app (build/icon.png e build/icon.ico) sem dependências externas.
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'build')
mkdirSync(outDir, { recursive: true })

const CRC_TABLE = new Int32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c
})
const crc32 = (buf) => {
  let c = -1
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}

function png(size, rgba) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const raw = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
const A = hex('#8b5cf6')
const B = hex('#ec4899')

function insideRoundRect(x, y, r) {
  const cx = Math.min(Math.max(x, r), 1 - r)
  const cy = Math.min(Math.max(y, r), 1 - r)
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r
}

function insideTriangle(x, y) {
  // Triângulo de "play" levemente deslocado para a direita (centro óptico).
  const p = [
    [0.4, 0.29],
    [0.4, 0.71],
    [0.74, 0.5]
  ]
  const s = (a, b) => (x - b[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (y - b[1])
  const d1 = s(p[0], p[1])
  const d2 = s(p[1], p[2])
  const d3 = s(p[2], p[0])
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))
}

function render(size) {
  const buf = Buffer.alloc(size * size * 4)
  const SS = 4
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0,
        g = 0,
        b = 0,
        a = 0
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = (px + (sx + 0.5) / SS) / size
          const y = (py + (sy + 0.5) / SS) / size
          if (!insideRoundRect(x, y, 0.23)) continue
          let col
          if (insideTriangle(x, y)) col = [255, 255, 255]
          else {
            const t = Math.min(1, Math.max(0, (x + y) / 2))
            const glow = Math.max(0, 0.18 - Math.hypot(x - 0.3, y - 0.25) * 0.35)
            col = A.map((v, i) => Math.min(255, v + (B[i] - v) * t + 255 * glow))
          }
          r += col[0]
          g += col[1]
          b += col[2]
          a += 255
        }
      }
      const n = SS * SS
      const o = (py * size + px) * 4
      const cov = a / n
      buf[o] = cov ? Math.round((r / n) * (255 / cov)) : 0
      buf[o + 1] = cov ? Math.round((g / n) * (255 / cov)) : 0
      buf[o + 2] = cov ? Math.round((b / n) * (255 / cov)) : 0
      buf[o + 3] = Math.round(cov)
    }
  }
  return png(size, buf)
}

const sizes = [16, 24, 32, 48, 64, 128, 256]
const pngs = sizes.map((s) => render(s))
writeFileSync(join(outDir, 'icon.png'), render(512))

// ICO com entradas PNG (suportado desde o Windows Vista).
const header = Buffer.alloc(6)
header.writeUInt16LE(0, 0)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(sizes.length, 4)
const dir = Buffer.alloc(16 * sizes.length)
let offset = 6 + dir.length
sizes.forEach((s, i) => {
  const e = i * 16
  dir[e] = s >= 256 ? 0 : s
  dir[e + 1] = s >= 256 ? 0 : s
  dir.writeUInt16LE(1, e + 4)
  dir.writeUInt16LE(32, e + 6)
  dir.writeUInt32LE(pngs[i].length, e + 8)
  dir.writeUInt32LE(offset, e + 12)
  offset += pngs[i].length
})
writeFileSync(join(outDir, 'icon.ico'), Buffer.concat([header, dir, ...pngs]))
console.log('Ícones gerados em build/')
