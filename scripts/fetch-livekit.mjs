// Baixa o livekit-server.exe oficial (Windows x64) para resources/bin.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'

const VERSION = '1.13.11'
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const binDir = join(root, 'resources', 'bin')
const target = join(binDir, 'livekit-server.exe')
const stamp = join(binDir, 'livekit-server.version')

if (existsSync(target) && existsSync(stamp) && readFileSync(stamp, 'utf8').trim() === VERSION) {
  console.log(`livekit-server ${VERSION} já está em resources/bin`)
  process.exit(0)
}

mkdirSync(binDir, { recursive: true })
const base = `https://github.com/livekit/livekit/releases/download/v${VERSION}`
const zipName = `livekit_${VERSION}_windows_amd64.zip`

async function download(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Falha ao baixar ${url}: HTTP ${res.status}`)
  return Buffer.from(await res.arrayBuffer())
}

console.log(`Baixando ${zipName}…`)
const [zip, checksums] = await Promise.all([download(`${base}/${zipName}`), download(`${base}/checksums.txt`)])

const expected = checksums
  .toString()
  .split('\n')
  .find((l) => l.trim().endsWith(zipName))
  ?.split(/\s+/)[0]
const actual = createHash('sha256').update(zip).digest('hex')
if (!expected || expected !== actual) throw new Error(`Checksum inválido para ${zipName}`)

const work = join(tmpdir(), `kami-livekit-${Date.now()}`)
mkdirSync(work, { recursive: true })
const zipPath = join(work, zipName)
writeFileSync(zipPath, zip)
execFileSync('tar', ['-xf', zipPath, '-C', work])
writeFileSync(target, readFileSync(join(work, 'livekit-server.exe')))
writeFileSync(stamp, VERSION)
rmSync(work, { recursive: true, force: true })
console.log(`livekit-server ${VERSION} pronto (checksum verificado).`)
