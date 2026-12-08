import { app, net, protocol } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, normalize, sep } from 'node:path'
import { EMOJI_BY_FILE, EMOJI_CDN, EMOJIS } from '../shared/emojis'

/**
 * Emojis da ferramenta de desenho. As imagens não vêm no instalador: cada computador baixa do
 * emoji.gg na primeira vez e guarda em %APPDATA%\Kami Stream\emoji-cache. A interface e a camada
 * de desenho carregam por "kami-emoji://e/<arquivo>" — só arquivos da lista são servidos.
 */

export const EMOJI_SCHEME = 'kami-emoji'
/** Arquivos de IA da câmera (MediaPipe): kami-asset://mp/<caminho dentro de resources/mediapipe>. */
export const ASSET_SCHEME = 'kami-asset'

/** Precisa rodar antes do app ficar pronto (registra todos os protocolos internos de uma vez). */
export function registerEmojiScheme(): void {
  const privileges = { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true }
  protocol.registerSchemesAsPrivileged([
    { scheme: EMOJI_SCHEME, privileges },
    { scheme: ASSET_SCHEME, privileges }
  ])
}

const ASSET_TYPES: Record<string, string> = { js: 'text/javascript', wasm: 'application/wasm', tflite: 'application/octet-stream' }

export function handleAssetProtocol(): void {
  const root = app.isPackaged ? join(process.resourcesPath, 'mediapipe') : join(app.getAppPath(), 'resources', 'mediapipe')
  protocol.handle(ASSET_SCHEME, (req) => {
    const rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, '')
    const path = normalize(join(root, rel))
    // Nada fora da pasta (evita "../").
    if (!path.startsWith(root + sep) || !existsSync(path)) return new Response('não encontrado', { status: 404 })
    const ext = path.split('.').pop() ?? ''
    return new Response(new Uint8Array(readFileSync(path)), {
      headers: { 'Content-Type': ASSET_TYPES[ext] ?? 'application/octet-stream', 'Access-Control-Allow-Origin': '*' }
    })
  })
}

const cacheDir = (): string => join(app.getPath('userData'), 'emoji-cache')

function contentType(buf: Buffer): string {
  if (buf.subarray(0, 4).toString('hex') === '89504e47') return 'image/png'
  if (buf.subarray(0, 3).toString('ascii') === 'GIF') return 'image/gif'
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF') return 'image/webp'
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg'
  return 'application/octet-stream'
}

const inflight = new Map<string, Promise<Buffer>>()

/** Lê do cache ou baixa do emoji.gg (uma vez só, mesmo com vários pedidos ao mesmo tempo). */
function load(file: string): Promise<Buffer> {
  const path = join(cacheDir(), file)
  if (existsSync(path)) return Promise.resolve(readFileSync(path))
  let p = inflight.get(file)
  if (!p) {
    p = (async () => {
      const res = await net.fetch(EMOJI_CDN + encodeURIComponent(file))
      if (!res.ok) throw new Error(`emoji.gg respondeu ${res.status}`)
      const buf = Buffer.from(await res.arrayBuffer())
      if (contentType(buf) === 'application/octet-stream') throw new Error('arquivo não é uma imagem')
      mkdirSync(cacheDir(), { recursive: true })
      writeFileSync(path + '.tmp', buf)
      renameSync(path + '.tmp', path)
      return buf
    })().finally(() => inflight.delete(file))
    inflight.set(file, p)
  }
  return p
}

export function handleEmojiProtocol(): void {
  protocol.handle(EMOJI_SCHEME, async (req) => {
    const file = decodeURIComponent(new URL(req.url).pathname.replace(/^\//, ''))
    if (!EMOJI_BY_FILE.has(file)) return new Response('não encontrado', { status: 404 })
    try {
      const buf = await load(file)
      return new Response(new Uint8Array(buf), {
        // CORS liberado: a interface lê os bytes com fetch para decodificar os quadros dos animados.
        headers: { 'Content-Type': contentType(buf), 'Cache-Control': 'max-age=31536000', 'Access-Control-Allow-Origin': '*' }
      })
    } catch (e) {
      return new Response(String((e as Error).message), { status: 502 })
    }
  })
}

/** Baixa em segundo plano os que faltam, para o seletor abrir instantâneo. */
export async function precacheEmojis(): Promise<void> {
  const missing = EMOJIS.filter((e) => !existsSync(join(cacheDir(), e.file)))
  let i = 0
  const worker = async (): Promise<void> => {
    while (i < missing.length) {
      const e = missing[i++]
      await load(e.file).catch(() => undefined)
    }
  }
  await Promise.all([worker(), worker(), worker()])
}
