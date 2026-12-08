import { DrawLayer } from './lib/draw'

// Camada transparente sobre a tela de quem transmite: mostra os desenhos que os amigos fazem.
const canvas = document.getElementById('c') as HTMLCanvasElement
const ctx = canvas.getContext('2d')!
const layer = new DrawLayer()
layer.onInvalidate = () => schedule()
let raf = 0

function resize(): void {
  const dpr = window.devicePixelRatio || 1
  canvas.width = Math.round(window.innerWidth * dpr)
  canvas.height = Math.round(window.innerHeight * dpr)
  schedule()
}

function frame(): void {
  raf = 0
  const busy = layer.render(ctx, { x: 0, y: 0, width: canvas.width, height: canvas.height })
  if (busy) schedule()
}

function schedule(): void {
  if (!raf) raf = requestAnimationFrame(frame)
}

window.addEventListener('resize', resize)
resize()

void window.kami.settings.get().then((s) => (layer.fadeMs = s.drawing.fadeSeconds * 1000))
window.kami.draw.onEvent((msg) => {
  if (msg.t === 'config') {
    if (msg.fadeSeconds !== undefined) layer.fadeMs = msg.fadeSeconds * 1000
    // Moldura da área transmitida (esta janela fica fora da captura, então não aparece no vídeo).
    if (msg.border !== undefined) document.body.classList.toggle('border', msg.border)
  } else layer.apply(msg)
  schedule()
})
