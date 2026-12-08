/**
 * Filtros da câmera.
 * Os 15 primeiros são do CSSgram (https://github.com/una/CSSgram, licença MIT, © Una Kravets):
 * cada um é um "filter" CSS + camadas de cor/gradiente com modo de mistura, reproduzidos aqui no canvas.
 * Os demais são do Kami Stream.
 */

type Stop = [number, string]

export type Fill =
  | { kind: 'color'; color: string }
  | { kind: 'linear'; to: 'right' | 'bottom'; stops: Stop[] }
  /** Gradiente radial "circle" do CSS: raio = distância do centro ao canto mais distante. */
  | { kind: 'radial'; cx: number; cy: number; stops: Stop[] }

export interface Layer {
  fill: Fill
  blend: GlobalCompositeOperation
  opacity?: number
}

export interface CameraFilter {
  id: string
  name: string
  /** Filtro no formato do CSS/canvas (ctx.filter). */
  css: string
  layers?: Layer[]
  /** Brilho suave (cópia desfocada misturada em "screen"). */
  glow?: number
  /** Pixelado: tamanho do bloco em fração da altura. */
  pixel?: number
}

const lin = (to: 'right' | 'bottom', ...stops: Stop[]): Fill => ({ kind: 'linear', to, stops })
const rad = (cx: number, cy: number, ...stops: Stop[]): Fill => ({ kind: 'radial', cx, cy, stops })
const col = (color: string): Fill => ({ kind: 'color', color })

export const CAMERA_FILTERS: CameraFilter[] = [
  { id: 'none', name: 'Nenhum', css: '' },
  // ── CSSgram ──
  { id: '1977', name: '1977', css: 'contrast(1.1) brightness(1.1) saturate(1.3)', layers: [{ fill: col('rgba(243,106,188,0.3)'), blend: 'screen' }] },
  {
    id: 'aden',
    name: 'Aden',
    css: 'hue-rotate(-20deg) contrast(0.9) saturate(0.85) brightness(1.2)',
    layers: [{ fill: lin('right', [0, 'rgba(66,10,14,0.2)'], [1, 'rgba(66,10,14,0)']), blend: 'darken' }]
  },
  {
    id: 'brooklyn',
    name: 'Brooklyn',
    css: 'contrast(0.9) brightness(1.1)',
    layers: [{ fill: rad(0.5, 0.5, [0.7, 'rgba(168,223,193,0.4)'], [1, '#c4b7c8']), blend: 'overlay' }]
  },
  {
    id: 'earlybird',
    name: 'Earlybird',
    css: 'contrast(0.9) sepia(0.2)',
    layers: [{ fill: rad(0.5, 0.5, [0.2, '#d0ba8e'], [0.85, '#360309'], [1, '#1d0210']), blend: 'overlay' }]
  },
  {
    id: 'gingham',
    name: 'Gingham',
    css: 'brightness(1.05) hue-rotate(-10deg)',
    layers: [{ fill: lin('right', [0, 'rgba(66,10,14,0.2)'], [1, 'rgba(66,10,14,0)']), blend: 'darken' }]
  },
  {
    id: 'hudson',
    name: 'Hudson',
    css: 'brightness(1.2) contrast(0.9) saturate(1.1)',
    layers: [{ fill: rad(0.5, 0.5, [0.5, '#a6b1ff'], [1, '#342134']), blend: 'multiply', opacity: 0.5 }]
  },
  { id: 'inkwell', name: 'Inkwell', css: 'sepia(0.3) contrast(1.1) brightness(1.1) grayscale(1)' },
  {
    id: 'lofi',
    name: 'Lo-Fi',
    css: 'saturate(1.1) contrast(1.5)',
    layers: [{ fill: rad(0.5, 0.5, [0.7 / 1.5, 'rgba(34,34,34,0)'], [1, '#222']), blend: 'multiply' }]
  },
  {
    id: 'mayfair',
    name: 'Mayfair',
    css: 'contrast(1.1) saturate(1.1)',
    layers: [
      {
        fill: rad(0.4, 0.4, [0, 'rgba(255,255,255,0.8)'], [0.3, 'rgba(255,200,200,0.6)'], [0.6, '#111'], [1, '#111']),
        blend: 'overlay',
        opacity: 0.4
      }
    ]
  },
  {
    id: 'nashville',
    name: 'Nashville',
    css: 'sepia(0.2) contrast(1.2) brightness(1.05) saturate(1.2)',
    layers: [
      { fill: col('rgba(247,176,153,0.56)'), blend: 'darken' },
      { fill: col('rgba(0,70,150,0.4)'), blend: 'lighten' }
    ]
  },
  {
    id: 'perpetua',
    name: 'Perpetua',
    css: '',
    layers: [{ fill: lin('bottom', [0, '#005b9a'], [1, '#e6c13d']), blend: 'soft-light', opacity: 0.5 }]
  },
  {
    id: 'reyes',
    name: 'Reyes',
    css: 'sepia(0.22) brightness(1.1) contrast(0.85) saturate(0.75)',
    layers: [{ fill: col('#efcdad'), blend: 'soft-light', opacity: 0.5 }]
  },
  {
    id: 'toaster',
    name: 'Toaster',
    css: 'contrast(1.5) brightness(0.9)',
    layers: [{ fill: rad(0.5, 0.5, [0, '#804e0f'], [1, '#3b003b']), blend: 'screen' }]
  },
  {
    id: 'walden',
    name: 'Walden',
    css: 'brightness(1.1) hue-rotate(-10deg) sepia(0.3) saturate(1.6)',
    layers: [{ fill: col('#0044cc'), blend: 'screen', opacity: 0.3 }]
  },
  {
    id: 'xpro2',
    name: 'X-Pro II',
    css: 'sepia(0.3)',
    layers: [{ fill: rad(0.5, 0.5, [0.4 / 1.1, '#e6e7e0'], [1, 'rgba(43,42,161,0.6)']), blend: 'color-burn' }]
  },
  // ── Kami Stream ──
  { id: 'pb', name: 'P&B', css: 'grayscale(1)' },
  { id: 'noir', name: 'Noir', css: 'grayscale(1) contrast(1.6) brightness(0.9)' },
  { id: 'sepia', name: 'Sépia', css: 'sepia(0.85) contrast(1.05)' },
  {
    id: 'vintage',
    name: 'Vintage',
    css: 'sepia(0.4) contrast(1.1) saturate(0.8)',
    layers: [{ fill: rad(0.5, 0.5, [0.55, 'rgba(30,15,0,0)'], [1, 'rgba(30,15,0,0.65)']), blend: 'multiply' }]
  },
  { id: 'quente', name: 'Quente', css: 'saturate(1.1)', layers: [{ fill: col('rgba(255,140,40,0.28)'), blend: 'soft-light' }] },
  { id: 'frio', name: 'Frio', css: 'saturate(0.95)', layers: [{ fill: col('rgba(40,120,255,0.28)'), blend: 'soft-light' }] },
  { id: 'vivido', name: 'Vívido', css: 'saturate(1.6) contrast(1.15)' },
  { id: 'sonho', name: 'Sonho', css: 'brightness(1.08) saturate(1.2)', glow: 0.45, layers: [{ fill: col('rgba(255,180,220,0.12)'), blend: 'screen' }] },
  {
    id: 'desbotado',
    name: 'Desbotado',
    css: 'contrast(0.8) saturate(0.6) brightness(1.1)',
    layers: [{ fill: col('rgba(255,240,220,0.15)'), blend: 'screen' }]
  },
  { id: 'pixel', name: 'Pixelado', css: 'saturate(1.2)', pixel: 0.025 },
  { id: 'negativo', name: 'Negativo', css: 'invert(1)' }
]

export const FILTER_BY_ID = new Map(CAMERA_FILTERS.map((f) => [f.id, f]))

/** Pinta uma camada (cor/gradiente) cobrindo w×h. */
export function paintFill(ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D, fill: Fill, w: number, h: number): void {
  if (fill.kind === 'color') ctx.fillStyle = fill.color
  else if (fill.kind === 'linear') {
    const g = fill.to === 'right' ? ctx.createLinearGradient(0, 0, w, 0) : ctx.createLinearGradient(0, 0, 0, h)
    for (const [o, c] of fill.stops) g.addColorStop(o, c)
    ctx.fillStyle = g
  } else {
    const cx = fill.cx * w
    const cy = fill.cy * h
    const r = Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy))
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r)
    for (const [o, c] of fill.stops) g.addColorStop(Math.min(1, Math.max(0, o)), c)
    ctx.fillStyle = g
  }
  ctx.fillRect(0, 0, w, h)
}

/** Equivalente em CSS (para as miniaturas do painel). */
export function fillCss(fill: Fill): string {
  if (fill.kind === 'color') return fill.color
  const stops = fill.stops.map(([o, c]) => `${c} ${Math.round(o * 100)}%`).join(', ')
  if (fill.kind === 'linear') return `linear-gradient(to ${fill.to}, ${stops})`
  return `radial-gradient(circle farthest-corner at ${fill.cx * 100}% ${fill.cy * 100}%, ${stops})`
}

// ───────────── fundos prontos ─────────────

export interface CameraBackgroundPreset {
  id: string
  name: string
  fill: Fill
  /** Camada extra por cima (brilhos etc.). */
  extra?: Fill
}

export const CAMERA_BACKGROUNDS: CameraBackgroundPreset[] = [
  {
    id: 'aurora',
    name: 'Aurora',
    fill: lin('bottom', [0, '#0f0c29'], [0.5, '#302b63'], [1, '#24243e']),
    extra: rad(0.3, 0.2, [0, 'rgba(0,255,170,0.35)'], [0.6, 'rgba(0,255,170,0)'])
  },
  { id: 'por-do-sol', name: 'Pôr do sol', fill: lin('bottom', [0, '#ff7e5f'], [0.55, '#feb47b'], [1, '#6a3093']) },
  { id: 'oceano', name: 'Oceano', fill: lin('bottom', [0, '#2b5876'], [1, '#4e4376']) },
  { id: 'floresta', name: 'Floresta', fill: lin('bottom', [0, '#134e5e'], [1, '#71b280']) },
  { id: 'sakura', name: 'Sakura', fill: lin('bottom', [0, '#ffdde1'], [1, '#ee9ca7']) },
  { id: 'neon', name: 'Neon', fill: lin('right', [0, '#fc00ff'], [1, '#00dbde']) },
  { id: 'estudio', name: 'Estúdio', fill: rad(0.5, 0.4, [0, '#5a5a66'], [1, '#141418']) },
  { id: 'kami', name: 'Kami', fill: rad(0.5, 0.35, [0, '#8b5cf6'], [1, '#0d0d14']) },
  { id: 'branco', name: 'Branco', fill: col('#f4f4f7') },
  { id: 'verde', name: 'Chroma', fill: col('#00b140') }
]

export const BACKGROUND_BY_ID = new Map(CAMERA_BACKGROUNDS.map((b) => [b.id, b]))

/** Imagem de fundo escolhida pela pessoa (guardada neste PC, reduzida a no máx. 1280 px). */
const CUSTOM_BG_KEY = 'kami.cameraBackground'

export function loadCustomBackground(): string | null {
  return localStorage.getItem(CUSTOM_BG_KEY)
}

export async function saveCustomBackground(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const url = canvas.toDataURL('image/jpeg', 0.85)
  localStorage.setItem(CUSTOM_BG_KEY, url)
  return url
}
