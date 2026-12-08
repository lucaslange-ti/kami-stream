<script lang="ts">
  import { videoContentRect } from '../lib/draw'
  import { session } from '../lib/session.svelte'

  /** Camada sobre o vídeo que captura o mouse e o envia para quem transmite (controle remoto). */
  let { video }: { video: HTMLVideoElement | undefined } = $props()

  let el = $state<HTMLDivElement>()
  let raf = 0
  let pendingMove: [number, number] | null = null
  const BUTTONS = ['left', 'middle', 'right'] as const
  const held = new Set<(typeof BUTTONS)[number]>()

  const win = (): Window => el?.ownerDocument.defaultView ?? window

  function norm(e: { clientX: number; clientY: number }): [number, number] | null {
    if (!el) return null
    const box = el.getBoundingClientRect()
    const r = video ? videoContentRect(video, box.width, box.height) : { x: 0, y: 0, width: box.width, height: box.height }
    if (r.width <= 0 || r.height <= 0) return null
    const x = (e.clientX - box.left - r.x) / r.width
    const y = (e.clientY - box.top - r.y) / r.height
    if (x < 0 || y < 0 || x > 1 || y > 1) return null
    return [Math.round(x * 100000) / 100000, Math.round(y * 100000) / 100000]
  }

  // Movimentos: no máximo um por quadro.
  function flushMove(): void {
    raf = 0
    if (!pendingMove) return
    session.sendControlInput({ t: 'move', x: pendingMove[0], y: pendingMove[1] })
    pendingMove = null
  }

  function move(e: PointerEvent): void {
    const p = norm(e)
    if (!p) return
    pendingMove = p
    if (!raf) raf = win().requestAnimationFrame(flushMove)
  }

  function down(e: PointerEvent): void {
    const b = BUTTONS[e.button]
    const p = norm(e)
    if (!b || !p) return
    e.preventDefault()
    el?.setPointerCapture(e.pointerId)
    held.add(b)
    session.sendControlInput({ t: 'button', x: p[0], y: p[1], b, down: true })
  }

  function up(e: PointerEvent): void {
    const b = BUTTONS[e.button]
    if (!b || !held.has(b)) return
    held.delete(b)
    // Soltar fora do vídeo ainda solta o botão lá (usa a borda mais próxima).
    const p = norm(e) ?? pendingMove ?? [0.5, 0.5]
    session.sendControlInput({ t: 'button', x: p[0], y: p[1], b, down: false })
  }

  function releaseAll(): void {
    for (const b of held) session.sendControlInput({ t: 'button', x: pendingMove?.[0] ?? 0.5, y: pendingMove?.[1] ?? 0.5, b, down: false })
    held.clear()
  }

  // Roda do mouse precisa de listener não-passivo para impedir a rolagem da página.
  $effect(() => {
    const node = el
    if (!node) return
    const wheel = (e: WheelEvent): void => {
      e.preventDefault()
      const p = norm(e)
      if (!p) return
      // Windows: 120 por "dente" da roda. Chromium entrega ~100 px por dente.
      const k = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1.2
      session.sendControlInput({ t: 'wheel', x: p[0], y: p[1], dy: Math.round(-e.deltaY * k), dx: Math.round(e.deltaX * k) })
    }
    node.addEventListener('wheel', wheel, { passive: false })
    return () => node.removeEventListener('wheel', wheel)
  })

  $effect(() => () => {
    releaseAll()
    if (raf) win().cancelAnimationFrame(raf)
  })
</script>

<div
  bind:this={el}
  class="control-layer"
  role="application"
  aria-label="Controle remoto do mouse"
  onpointermove={move}
  onpointerdown={down}
  onpointerup={up}
  onpointercancel={up}
  oncontextmenu={(e) => e.preventDefault()}
  ondblclick={(e) => e.stopPropagation()}
></div>

<style>
  .control-layer {
    position: absolute;
    inset: 0;
    z-index: 1;
    cursor: default;
    touch-action: none;
  }
</style>
