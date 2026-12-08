import type { DrawMessage } from '../../../shared/types'
import { EMOJI_LIFETIME_MS, EMOJI_OPACITY, EMOJI_OPACITY_MIN, EMOJI_SIZE_MAX, EMOJI_SIZE_MIN } from '../../../shared/emojis'
import { emojiImage } from './emojis'

/** Traços e "pings" desenhados sobre uma transmissão (coordenadas normalizadas 0..1). */
interface Stroke {
  from: string
  color: string
  width: number
  points: [number, number][]
  updated: number
  done: boolean
}

interface Ping {
  id: string
  from: string
  x: number
  y: number
  color: string
  name: string
  created: number
}

interface StuckEmoji {
  id: string
  from: string
  e: string
  x: number
  y: number
  s: number
  o: number
  created: number
}

export interface ContentRect {
  x: number
  y: number
  width: number
  height: number
}

const PING_MS = 1600
const FADE_TAIL_MS = 700

export class DrawLayer {
  private strokes = new Map<string, Stroke>()
  private pings: Ping[] = []
  private emojis: StuckEmoji[] = []
  fadeMs = 4000
  /** Chamado quando algo precisa ser redesenhado sem mensagem nova (ex.: imagem de emoji carregou). */
  onInvalidate: () => void = () => undefined

  get empty(): boolean {
    return this.strokes.size === 0 && this.pings.length === 0 && this.emojis.length === 0
  }

  apply(msg: DrawMessage): void {
    const now = performance.now()
    if (msg.t === 'stroke') {
      let s = this.strokes.get(msg.id)
      if (!s) {
        s = { from: msg.from, color: msg.c, width: msg.w, points: [], updated: now, done: false }
        this.strokes.set(msg.id, s)
      }
      s.points.push(...msg.p)
      s.updated = now
      if (msg.end) s.done = true
    } else if (msg.t === 'ping') {
      this.pings.push({ id: msg.id, from: msg.from, x: msg.x, y: msg.y, color: msg.c, name: msg.name, created: now })
    } else if (msg.t === 'emoji') {
      const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, Number(v) || 0))
      this.emojis.push({
        id: msg.id,
        from: msg.from,
        e: String(msg.e),
        x: clamp(msg.x, 0, 1),
        y: clamp(msg.y, 0, 1),
        s: clamp(msg.s, EMOJI_SIZE_MIN, EMOJI_SIZE_MAX),
        o: clamp(msg.o ?? EMOJI_OPACITY, EMOJI_OPACITY_MIN, 1),
        created: now
      })
      if (this.emojis.length > 60) this.emojis.shift()
    } else if (msg.t === 'clear') {
      if (msg.to === '*') {
        for (const [id, s] of this.strokes) if (s.from === msg.from) this.strokes.delete(id)
        this.pings = this.pings.filter((p) => p.from !== msg.from)
        this.emojis = this.emojis.filter((e) => e.from !== msg.from)
      } else {
        this.strokes.clear()
        this.pings = []
        this.emojis = []
      }
    }
  }

  clear(): void {
    this.strokes.clear()
    this.pings = []
    this.emojis = []
  }

  /** Desenha no contexto; devolve true se ainda há algo animando. */
  render(ctx: CanvasRenderingContext2D, rect: ContentRect): boolean {
    const now = performance.now()
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
    const scale = rect.height / 1080
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    for (const [id, s] of this.strokes) {
      let alpha = 1
      if (s.done) {
        const age = now - s.updated
        if (age > this.fadeMs) {
          this.strokes.delete(id)
          continue
        }
        const tailStart = this.fadeMs - FADE_TAIL_MS
        if (age > tailStart) alpha = 1 - (age - tailStart) / FADE_TAIL_MS
      }
      if (s.points.length === 0) continue
      ctx.globalAlpha = alpha
      ctx.strokeStyle = s.color
      ctx.lineWidth = Math.max(2, s.width * scale)
      ctx.shadowColor = 'rgba(0,0,0,0.45)'
      ctx.shadowBlur = 4 * scale
      ctx.beginPath()
      const [x0, y0] = s.points[0]
      ctx.moveTo(rect.x + x0 * rect.width, rect.y + y0 * rect.height)
      if (s.points.length === 1) ctx.lineTo(rect.x + x0 * rect.width + 0.1, rect.y + y0 * rect.height)
      for (let i = 1; i < s.points.length; i++) {
        const [x, y] = s.points[i]
        ctx.lineTo(rect.x + x * rect.width, rect.y + y * rect.height)
      }
      ctx.stroke()
    }
    ctx.shadowBlur = 0

    // Emojis: opacidade escolhida por quem colou; somem depois de 3 s (com um esmaecer curto no fim).
    // Animados trocam de quadro a cada frame (o laço continua enquanto houver emoji na tela).
    this.emojis = this.emojis.filter((e) => now - e.created < EMOJI_LIFETIME_MS)
    for (const e of this.emojis) {
      const img = emojiImage(e.e, this.onInvalidate, now)
      if (!img) continue
      const age = now - e.created
      const tail = 250
      const fade = age > EMOJI_LIFETIME_MS - tail ? (EMOJI_LIFETIME_MS - age) / tail : 1
      const h = e.s * rect.height
      const w = (h * img.width) / Math.max(1, img.height)
      ctx.globalAlpha = e.o * Math.max(0, fade)
      ctx.drawImage(img, rect.x + e.x * rect.width - w / 2, rect.y + e.y * rect.height - h / 2, w, h)
    }

    this.pings = this.pings.filter((p) => now - p.created < PING_MS)
    for (const p of this.pings) {
      const t = (now - p.created) / PING_MS
      const cx = rect.x + p.x * rect.width
      const cy = rect.y + p.y * rect.height
      const r = (12 + 46 * t) * Math.max(0.6, scale)
      ctx.globalAlpha = 1 - t
      ctx.strokeStyle = p.color
      ctx.lineWidth = 4 * Math.max(0.6, scale)
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      ctx.stroke()
      ctx.fillStyle = p.color
      ctx.beginPath()
      ctx.arc(cx, cy, 6 * Math.max(0.6, scale), 0, Math.PI * 2)
      ctx.fill()
      if (p.name) {
        ctx.font = `600 ${Math.round(14 * Math.max(0.8, scale))}px "Segoe UI Variable Text", "Segoe UI", sans-serif`
        ctx.fillStyle = '#fff'
        ctx.shadowColor = 'rgba(0,0,0,0.8)'
        ctx.shadowBlur = 4
        ctx.fillText(p.name, cx + 14, cy - 14)
        ctx.shadowBlur = 0
      }
    }
    ctx.globalAlpha = 1
    return !this.empty
  }
}

/** Retângulo onde o vídeo realmente aparece dentro do elemento (object-fit: contain). */
export function videoContentRect(video: HTMLVideoElement, w: number, h: number): ContentRect {
  const vw = video.videoWidth || 16
  const vh = video.videoHeight || 9
  const scale = Math.min(w / vw, h / vh)
  const width = vw * scale
  const height = vh * scale
  return { x: (w - width) / 2, y: (h - height) / 2, width, height }
}

export const randomId = (): string => Math.random().toString(36).slice(2, 10)
