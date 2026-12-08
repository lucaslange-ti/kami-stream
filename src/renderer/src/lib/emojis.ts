import { EMOJI_BY_ID, EMOJIS, emojiUrl, type EmojiInfo } from '../../../shared/emojis'

/** Imagens já carregadas (compartilhadas por todas as camadas de desenho desta janela). */
const images = new Map<string, HTMLImageElement>()

/**
 * Emojis animados (GIF/WebP/APNG): o canvas só desenha o 1º quadro de uma <img> animada
 * (regra do navegador), então os quadros são decodificados com ImageDecoder e o quadro certo
 * é escolhido pelo relógio. Estáticos continuam usando a <img> comum.
 */
interface Animation {
  frames: ImageBitmap[]
  /** Fim de cada quadro em ms, acumulado (último = duração total). */
  ends: number[]
}
const animations = new Map<string, Animation | 'static' | 'loading'>()

function sniffType(buf: ArrayBuffer): string | null {
  const b = new Uint8Array(buf, 0, Math.min(16, buf.byteLength))
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif'
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) return 'image/webp'
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png'
  return null
}

async function decodeAnimation(id: string, url: string): Promise<Animation | 'static'> {
  if (typeof ImageDecoder === 'undefined') return 'static'
  const data = await (await fetch(url)).arrayBuffer()
  const type = sniffType(data)
  if (!type || !(await ImageDecoder.isTypeSupported(type))) return 'static'
  const decoder = new ImageDecoder({ data, type })
  try {
    await decoder.tracks.ready
    const count = decoder.tracks.selectedTrack?.frameCount ?? 1
    if (count <= 1) return 'static'
    const frames: ImageBitmap[] = []
    const ends: number[] = []
    let t = 0
    for (let i = 0; i < Math.min(count, 300); i++) {
      const { image } = await decoder.decode({ frameIndex: i })
      // Quadros sem duração (ou absurdamente curtos) viram 100 ms, como os navegadores fazem.
      const ms = image.duration && image.duration >= 20000 ? image.duration / 1000 : 100
      frames.push(await createImageBitmap(image))
      image.close()
      t += ms
      ends.push(t)
    }
    return { frames, ends }
  } finally {
    decoder.close()
  }
}

function currentFrame(a: Animation, now: number): ImageBitmap {
  const total = a.ends[a.ends.length - 1]
  const t = now % total
  let i = 0
  while (i < a.ends.length - 1 && t >= a.ends[i]) i++
  return a.frames[i]
}

/**
 * O que desenhar agora para este emoji (quadro atual se for animado), ou null enquanto carrega.
 * `onReady` é chamado quando ficar pronto (para redesenhar).
 */
export function emojiImage(id: string, onReady: () => void, now = performance.now()): CanvasImageSource & { width: number; height: number } | null {
  const info = EMOJI_BY_ID.get(id)
  if (!info) return null
  const anim = animations.get(id)
  if (anim === undefined) {
    animations.set(id, 'loading')
    decodeAnimation(id, emojiUrl(info))
      .catch(() => 'static' as const)
      .then((a) => {
        animations.set(id, a)
        onReady()
      })
    return null
  }
  if (anim === 'loading') return null
  if (anim !== 'static') return currentFrame(anim, now)
  let img = images.get(id)
  if (!img) {
    img = new Image()
    img.decoding = 'async'
    img.src = emojiUrl(info)
    images.set(id, img)
  }
  if (img.complete && img.naturalWidth > 0) return img
  img.addEventListener('load', onReady, { once: true })
  return null
}

/** Favoritos primeiro (na ordem em que foram marcados), depois os mais usados, depois o ranking do site. */
export function sortEmojis(favorites: string[], usage: [string, number][]): { favorites: EmojiInfo[]; others: EmojiInfo[] } {
  const fav = favorites.map((id) => EMOJI_BY_ID.get(id)).filter((e): e is EmojiInfo => !!e)
  const favSet = new Set(fav.map((e) => e.id))
  const uses = new Map(usage)
  const others = EMOJIS.filter((e) => !favSet.has(e.id)).sort(
    (a, b) => (uses.get(b.id) ?? 0) - (uses.get(a.id) ?? 0) || a.rank - b.rank
  )
  return { favorites: fav, others }
}

export function withUse(usage: [string, number][], id: string): [string, number][] {
  const map = new Map(usage)
  map.set(id, (map.get(id) ?? 0) + 1)
  return [...map.entries()]
}

export function toggledFavorite(favorites: string[], id: string): string[] {
  return favorites.includes(id) ? favorites.filter((f) => f !== id) : [...favorites, id]
}
