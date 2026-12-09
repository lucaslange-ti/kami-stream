import type { CameraMakeup } from '../../../shared/types'

/**
 * Maquiagem virtual sobre os 478 pontos do MediaPipe Face Landmarker.
 * Os índices abaixo são do mapa oficial (canonical face mesh). "Direito/esquerdo" é o lado da pessoa.
 */

export interface Pt {
  x: number
  y: number
}

const LIPS_OUTER = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185]
const LIPS_INNER = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191]
/** Lábio inferior (contorno externo de baixo + interno de baixo), para o brilho. */
const LOWER_LIP_CENTER = [17, 14]

interface EyeSide {
  /** Pálpebra de cima, do canto de fora para o de dentro. */
  upper: number[]
  /** Pálpebra de baixo, do canto de fora para o de dentro. */
  lower: number[]
  /** Sobrancelha: borda de cima e de baixo, de fora para dentro. */
  browUpper: number[]
  browLower: number[]
  /** Centro da bochecha (blush). */
  cheek: number
}

const RIGHT: EyeSide = {
  upper: [33, 246, 161, 160, 159, 158, 157, 173, 133],
  lower: [33, 7, 163, 144, 145, 153, 154, 155, 133],
  browUpper: [70, 63, 105, 66, 107],
  browLower: [46, 53, 52, 65, 55],
  cheek: 50
}
const LEFT: EyeSide = {
  upper: [263, 466, 388, 387, 386, 385, 384, 398, 362],
  lower: [263, 249, 390, 373, 374, 380, 381, 382, 362],
  browUpper: [300, 293, 334, 296, 336],
  browLower: [276, 283, 282, 295, 285],
  cheek: 280
}

/** Laterais do rosto (largura do rosto, para escalar tudo). */
const FACE_L = 234
const FACE_R = 454

export const LIP_COLORS = ['#c2185b', '#d32f2f', '#8e2441', '#5b1a2e', '#e57373', '#ff7f6e', '#b5655b', '#a0522d', '#9c27b0', '#222222']
export const BLUSH_COLORS = ['#f06292', '#ff8a80', '#ffab91', '#e57373', '#ce93d8', '#d7a086']
export const SHADOW_COLORS = ['#8d6e63', '#c9a27e', '#d4af37', '#b76e79', '#6a1b9a', '#1565c0', '#2e7d32', '#3a3a3a', '#e91e63', '#ff7043']
export const LINER_COLORS = ['#1a1a1a', '#4e342e', '#0d47a1', '#4a148c', '#1b5e20']
export const BROW_COLORS = ['#3e2723', '#5d4037', '#8d6e63', '#212121', '#a1887f']

export interface MakeupPreset {
  id: string
  name: string
  value: Partial<CameraMakeup>
}

export const MAKEUP_PRESETS: MakeupPreset[] = [
  {
    id: 'natural',
    name: 'Natural',
    value: { lips: 0.35, lipColor: '#b5655b', lipFinish: 'gloss', blush: 0.3, blushColor: '#ffab91', shadow: 0.25, shadowColor: '#c9a27e', liner: 0, brows: 0.3, browColor: '#5d4037', concealer: 0.5 }
  },
  {
    id: 'dia',
    name: 'Dia a dia',
    value: { lips: 0.55, lipColor: '#e57373', lipFinish: 'gloss', blush: 0.45, blushColor: '#f06292', shadow: 0.35, shadowColor: '#b76e79', liner: 0.35, linerColor: '#4e342e', brows: 0.4, browColor: '#5d4037', concealer: 0.5 }
  },
  {
    id: 'festa',
    name: 'Festa',
    value: { lips: 0.8, lipColor: '#d32f2f', lipFinish: 'gloss', blush: 0.45, blushColor: '#e57373', shadow: 0.6, shadowColor: '#d4af37', liner: 0.75, linerColor: '#1a1a1a', brows: 0.5, browColor: '#3e2723', concealer: 0.6 }
  },
  {
    id: 'kbeauty',
    name: 'K-beauty',
    value: { lips: 0.6, lipColor: '#ff7f6e', lipFinish: 'gloss', blush: 0.55, blushColor: '#ff8a80', shadow: 0.35, shadowColor: '#ffab91', liner: 0.25, linerColor: '#4e342e', brows: 0.3, browColor: '#8d6e63', concealer: 0.6 }
  },
  {
    id: 'glam',
    name: 'Glam',
    value: { lips: 0.75, lipColor: '#8e2441', lipFinish: 'matte', blush: 0.4, blushColor: '#d7a086', shadow: 0.7, shadowColor: '#3a3a3a', liner: 0.85, linerColor: '#1a1a1a', brows: 0.55, browColor: '#212121', concealer: 0.6 }
  },
  {
    id: 'gotica',
    name: 'Gótica',
    value: { lips: 0.9, lipColor: '#5b1a2e', lipFinish: 'matte', blush: 0, shadow: 0.8, shadowColor: '#3a3a3a', liner: 0.9, linerColor: '#1a1a1a', brows: 0.5, browColor: '#212121', concealer: 0.4 }
  },
  {
    id: 'fada',
    name: 'Fada',
    value: { lips: 0.6, lipColor: '#9c27b0', lipFinish: 'gloss', blush: 0.45, blushColor: '#ce93d8', shadow: 0.6, shadowColor: '#6a1b9a', liner: 0.4, linerColor: '#4a148c', brows: 0.25, browColor: '#8d6e63', concealer: 0.5 }
  }
]

export function makeupActive(m: CameraMakeup): boolean {
  return m.lips > 0 || m.blush > 0 || m.shadow > 0 || m.liner > 0 || m.brows > 0 || m.concealer > 0
}

// ───────────── suavização entre quadros ─────────────

/**
 * Filtro adaptativo: parado → média forte (sem tremedeira); mexendo → segue rápido (sem atraso).
 * As coordenadas são normalizadas (0..1) do quadro da câmera.
 */
export class LandmarkSmoother {
  private pts: Float32Array | null = null

  update(raw: { x: number; y: number }[]): Float32Array {
    const n = raw.length
    if (!this.pts || this.pts.length !== n * 2) {
      this.pts = new Float32Array(n * 2)
      raw.forEach((p, i) => {
        this.pts![i * 2] = p.x
        this.pts![i * 2 + 1] = p.y
      })
      return this.pts
    }
    const p = this.pts
    const scale = Math.max(0.02, Math.hypot(raw[FACE_R].x - raw[FACE_L].x, raw[FACE_R].y - raw[FACE_L].y))
    // Movimento médio do rosto, em larguras de rosto.
    let move = 0
    for (let i = 0; i < n; i += 7) move += Math.hypot(raw[i].x - p[i * 2], raw[i].y - p[i * 2 + 1])
    move /= Math.ceil(n / 7) * scale
    const k = Math.min(1, 0.28 + move * 9)
    for (let i = 0; i < n; i++) {
      p[i * 2] += (raw[i].x - p[i * 2]) * k
      p[i * 2 + 1] += (raw[i].y - p[i * 2 + 1]) * k
    }
    return p
  }

  reset(): void {
    this.pts = null
  }
}

// ───────────── desenho ─────────────

type Ctx = OffscreenCanvasRenderingContext2D

const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y)

function path(ctx: Ctx, pts: Pt[], close = true): void {
  ctx.moveTo(pts[0].x, pts[0].y)
  // Curva suave passando pelos pontos médios.
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i]
    const next = pts[(i + 1) % pts.length]
    if (!close && i === pts.length - 1) ctx.lineTo(p.x, p.y)
    else {
      const m = lerp(p, next, 0.5)
      ctx.quadraticCurveTo(p.x, p.y, m.x, m.y)
    }
  }
  if (close) ctx.closePath()
}

function hexAlpha(hex: string, a: number): string {
  const v = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16)
  return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${Math.max(0, Math.min(1, a))})`
}

/** Ponto na polilinha (por fração do comprimento em índices). */
function along(pts: Pt[], t: number): Pt {
  const f = t * (pts.length - 1)
  const i = Math.min(pts.length - 2, Math.floor(f))
  return lerp(pts[i], pts[i + 1], f - i)
}

/**
 * Desenha a maquiagem em `ctx` (que já contém o quadro). `at(i)` dá o ponto `i` nas coordenadas do canvas.
 */
export function drawMakeup(ctx: Ctx, at: (i: number) => Pt, m: CameraMakeup): void {
  const faceW = dist(at(FACE_L), at(FACE_R))
  if (faceW < 24) return
  const pts = (ids: number[]): Pt[] => ids.map(at)
  const blur = (px: number): string => `blur(${Math.max(0.5, px).toFixed(1)}px)`
  ctx.save()

  // ── olheiras: clareia de leve logo abaixo dos olhos ──
  if (m.concealer > 0) {
    for (const side of [RIGHT, LEFT]) {
      const lower = pts(side.lower)
      const eyeW = dist(lower[0], lower[lower.length - 1])
      const below = lower.map((p) => ({ x: p.x, y: p.y + eyeW * 0.42 }))
      const shape = [...lower, ...below.reverse()]
      ctx.filter = blur(eyeW * 0.16)
      ctx.globalCompositeOperation = 'soft-light'
      ctx.globalAlpha = m.concealer * 0.8
      ctx.fillStyle = '#ffe3cf'
      ctx.beginPath()
      path(ctx, shape)
      ctx.fill()
      ctx.globalCompositeOperation = 'screen'
      ctx.globalAlpha = m.concealer * 0.12
      ctx.fill()
    }
  }

  // ── sombra: entre a pálpebra e a sobrancelha, sem invadir o olho ──
  if (m.shadow > 0) {
    for (const side of [RIGHT, LEFT]) {
      const upper = pts(side.upper)
      const brow = pts(side.browLower)
      const eyeW = dist(upper[0], upper[upper.length - 1])
      const top = upper.map((p, i) => lerp(p, along(brow, i / (upper.length - 1)), 0.58))
      // um pouco além do canto de fora (esfumado)
      top[0] = lerp(top[0], { x: top[0].x + (upper[0].x - upper[upper.length - 1].x) * 0.12, y: top[0].y }, 1)
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, 0, ctx.canvas.width, ctx.canvas.height)
      path(ctx, [...upper, ...pts(side.lower).slice(1, -1).reverse()])
      ctx.clip('evenodd')
      ctx.filter = blur(eyeW * 0.12)
      ctx.globalCompositeOperation = 'multiply'
      ctx.globalAlpha = m.shadow * 0.55
      ctx.fillStyle = m.shadowColor
      ctx.beginPath()
      path(ctx, [...upper, ...top.reverse()])
      ctx.fill()
      ctx.globalCompositeOperation = 'color'
      ctx.globalAlpha = m.shadow * 0.3
      ctx.fill()
      ctx.restore()
    }
  }

  // ── sobrancelhas: preenche e escurece ──
  if (m.brows > 0) {
    for (const side of [RIGHT, LEFT]) {
      const up = pts(side.browUpper)
      const lo = pts(side.browLower)
      const w = dist(up[0], up[up.length - 1])
      ctx.filter = blur(w * 0.04)
      ctx.globalCompositeOperation = 'multiply'
      ctx.globalAlpha = m.brows * 0.7
      ctx.fillStyle = m.browColor
      ctx.beginPath()
      path(ctx, [...up, ...lo.reverse()])
      ctx.fill()
    }
  }

  // ── delineado: traço na pálpebra de cima, com "gatinho" no canto de fora ──
  if (m.liner > 0) {
    for (const side of [RIGHT, LEFT]) {
      const upper = pts(side.upper)
      const outer = upper[0]
      const inner = upper[upper.length - 1]
      const eyeW = dist(outer, inner)
      const dir = { x: (outer.x - inner.x) / eyeW, y: (outer.y - inner.y) / eyeW }
      // "para cima" do olho (perpendicular, apontando para a sobrancelha)
      const brow = at(side.browLower[2])
      let up = { x: -dir.y, y: dir.x }
      if ((brow.x - outer.x) * up.x + (brow.y - outer.y) * up.y < 0) up = { x: -up.x, y: -up.y }
      const wing = {
        x: outer.x + dir.x * eyeW * 0.28 + up.x * eyeW * 0.16,
        y: outer.y + dir.y * eyeW * 0.28 + up.y * eyeW * 0.16
      }
      const lw = eyeW * (0.035 + m.liner * 0.05)
      // Linha engrossando do canto de dentro para fora (polígono cheio, fica mais natural que stroke).
      const topEdge = upper.map((p, i) => {
        const t = 1 - i / (upper.length - 1)
        return { x: p.x + up.x * lw * (0.3 + t), y: p.y + up.y * lw * (0.3 + t) }
      })
      ctx.filter = blur(eyeW * 0.012)
      ctx.globalCompositeOperation = 'source-over'
      ctx.globalAlpha = Math.min(1, m.liner * 1.1)
      ctx.fillStyle = m.linerColor
      ctx.beginPath()
      ctx.moveTo(wing.x, wing.y)
      for (const p of topEdge) ctx.lineTo(p.x, p.y)
      for (let i = upper.length - 1; i >= 0; i--) ctx.lineTo(upper[i].x, upper[i].y)
      ctx.closePath()
      ctx.fill()
    }
  }

  // ── blush ──
  if (m.blush > 0) {
    for (const side of [RIGHT, LEFT]) {
      const c = at(side.cheek)
      const eye = at(side.lower[4])
      const center = lerp(c, eye, 0.18)
      const r = faceW * 0.16
      ctx.filter = 'none'
      const g = ctx.createRadialGradient(center.x, center.y, 0, center.x, center.y, r)
      g.addColorStop(0, hexAlpha(m.blushColor, 1))
      g.addColorStop(0.55, hexAlpha(m.blushColor, 0.5))
      g.addColorStop(1, hexAlpha(m.blushColor, 0))
      ctx.fillStyle = g
      ctx.globalCompositeOperation = 'soft-light'
      ctx.globalAlpha = Math.min(1, m.blush * 1.3)
      ctx.beginPath()
      ctx.ellipse(center.x, center.y, r * 1.15, r * 0.85, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.globalCompositeOperation = 'multiply'
      ctx.globalAlpha = m.blush * 0.6
      ctx.fill()
      ctx.globalCompositeOperation = 'color'
      ctx.globalAlpha = m.blush * 0.3
      ctx.fill()
    }
  }

  // ── batom ──
  if (m.lips > 0) {
    const outer = pts(LIPS_OUTER)
    const inner = pts(LIPS_INNER)
    const mouthW = dist(outer[0], outer[10])
    const lipShape = (): void => {
      ctx.beginPath()
      path(ctx, outer)
      path(ctx, inner)
    }
    ctx.filter = blur(mouthW * 0.012)
    // cor mantendo a luz/sombra dos lábios + um pouco de profundidade
    ctx.fillStyle = m.lipColor
    ctx.globalCompositeOperation = 'color'
    ctx.globalAlpha = Math.min(1, m.lips * 0.75)
    lipShape()
    ctx.fill('evenodd')
    ctx.globalCompositeOperation = 'multiply'
    ctx.globalAlpha = m.lips * (m.lipFinish === 'matte' ? 0.55 : 0.4)
    lipShape()
    ctx.fill('evenodd')
    if (m.lipFinish === 'gloss') {
      // brilho no centro do lábio de baixo
      const a = at(LOWER_LIP_CENTER[0])
      const b = at(LOWER_LIP_CENTER[1])
      const c = lerp(a, b, 0.45)
      ctx.save()
      lipShape()
      ctx.clip('evenodd')
      ctx.filter = blur(mouthW * 0.05)
      ctx.globalCompositeOperation = 'screen'
      ctx.globalAlpha = 0.35 + m.lips * 0.3
      ctx.fillStyle = '#ffffff'
      ctx.beginPath()
      ctx.ellipse(c.x, c.y, mouthW * 0.16, Math.max(1, dist(a, b) * 0.16), Math.atan2(outer[10].y - outer[0].y, outer[10].x - outer[0].x), 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
  }

  ctx.restore()
}
