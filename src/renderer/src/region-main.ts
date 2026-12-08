// Seletor de área: escurece a tela e deixa o usuário arrastar um retângulo.
const canvas = document.getElementById('c') as HTMLCanvasElement
const ctx = canvas.getContext('2d')!
const actions = document.getElementById('actions')!
const scale = Number(new URLSearchParams(location.search).get('scale')) || window.devicePixelRatio || 1
const MIN = 24 // tamanho mínimo em pixels de tela

let start: [number, number] | null = null
let rect: { x: number; y: number; w: number; h: number } | null = null
let dragging = false
/** Arrastando de dentro da área já marcada: move em vez de começar outra. */
let moveFrom: { px: number; py: number; x: number; y: number } | null = null

const inside = (x: number, y: number): boolean =>
  !!rect && rect.w >= MIN && rect.h >= MIN && x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h

function resize(): void {
  const dpr = window.devicePixelRatio || 1
  canvas.width = Math.round(innerWidth * dpr)
  canvas.height = Math.round(innerHeight * dpr)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  draw()
}

function draw(): void {
  ctx.clearRect(0, 0, innerWidth, innerHeight)
  ctx.fillStyle = 'rgba(5, 5, 12, 0.45)'
  ctx.fillRect(0, 0, innerWidth, innerHeight)
  if (!rect) return
  ctx.clearRect(rect.x, rect.y, rect.w, rect.h)
  ctx.fillStyle = 'rgba(0, 0, 0, 0.01)' // quase invisível, mas mantém os cliques nesta janela
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h)
  ctx.strokeStyle = '#a78bfa'
  ctx.lineWidth = 2
  ctx.setLineDash([8, 5])
  ctx.strokeRect(rect.x - 1, rect.y - 1, rect.w + 2, rect.h + 2)
  ctx.setLineDash([])
  // Tamanho real (pixels da tela, não DIP)
  const label = `${Math.round(rect.w * scale)} × ${Math.round(rect.h * scale)}`
  ctx.font = '600 13px "Segoe UI", sans-serif'
  const tw = ctx.measureText(label).width + 16
  const ly = rect.y > 30 ? rect.y - 28 : rect.y + rect.h + 6
  ctx.fillStyle = 'rgba(14, 14, 22, 0.9)'
  ctx.beginPath()
  ctx.roundRect(rect.x, ly, tw, 22, 6)
  ctx.fill()
  ctx.fillStyle = '#fff'
  ctx.fillText(label, rect.x + 8, ly + 15)
}

function placeActions(): void {
  if (!rect || dragging || rect.w < MIN || rect.h < MIN) {
    actions.classList.remove('show')
    return
  }
  actions.classList.add('show')
  const bw = actions.offsetWidth || 260
  const below = rect.y + rect.h + 48 < innerHeight
  actions.style.left = `${Math.min(Math.max(8, rect.x + rect.w - bw), innerWidth - bw - 8)}px`
  actions.style.top = `${below ? rect.y + rect.h + 10 : Math.max(8, rect.y + rect.h - 42)}px`
}

function confirm(): void {
  if (!rect || rect.w < MIN || rect.h < MIN) return
  window.kami.region.done({
    x: rect.x / innerWidth,
    y: rect.y / innerHeight,
    w: rect.w / innerWidth,
    h: rect.h / innerHeight
  })
}

canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return
  canvas.setPointerCapture(e.pointerId)
  dragging = true
  if (inside(e.clientX, e.clientY)) {
    moveFrom = { px: e.clientX, py: e.clientY, x: rect!.x, y: rect!.y }
    start = null
  } else {
    moveFrom = null
    start = [e.clientX, e.clientY]
    rect = { x: e.clientX, y: e.clientY, w: 0, h: 0 }
  }
  placeActions()
  draw()
})

canvas.addEventListener('pointermove', (e) => {
  canvas.style.cursor = !dragging && inside(e.clientX, e.clientY) ? 'move' : moveFrom ? 'move' : 'crosshair'
  if (!dragging) return
  if (moveFrom && rect) {
    rect = {
      ...rect,
      x: Math.max(0, Math.min(moveFrom.x + e.clientX - moveFrom.px, innerWidth - rect.w)),
      y: Math.max(0, Math.min(moveFrom.y + e.clientY - moveFrom.py, innerHeight - rect.h))
    }
  } else if (start) {
    const x = Math.max(0, Math.min(e.clientX, innerWidth))
    const y = Math.max(0, Math.min(e.clientY, innerHeight))
    rect = { x: Math.min(start[0], x), y: Math.min(start[1], y), w: Math.abs(x - start[0]), h: Math.abs(y - start[1]) }
  }
  draw()
})

canvas.addEventListener('pointerup', () => {
  dragging = false
  moveFrom = null
  start = null
  if (rect && (rect.w < MIN || rect.h < MIN)) rect = null
  draw()
  placeActions()
})

canvas.addEventListener('dblclick', (e) => {
  if (inside(e.clientX, e.clientY)) confirm()
})
document.getElementById('ok')!.addEventListener('click', confirm)
document.getElementById('redo')!.addEventListener('click', () => {
  rect = null
  draw()
  placeActions()
})
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') window.kami.region.done(null)
  if (e.key === 'Enter') confirm()
})
window.addEventListener('resize', resize)
resize()
