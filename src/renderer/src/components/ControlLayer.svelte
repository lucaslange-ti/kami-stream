<script lang="ts">
  import { videoContentRect } from '../lib/draw'
  import { session } from '../lib/session.svelte'
  import { settings } from '../lib/settings.svelte'

  /**
   * Camada sobre o vídeo que captura o mouse e o envia para quem transmite (controle remoto).
   * Normal: posição absoluta (área de trabalho, menus).
   * Modo jogo: o cursor fica preso no vídeo (Pointer Lock) e só o deslocamento é enviado, como um
   * mouse físico — é o que jogos com câmera no mouse entendem. Esc solta o cursor.
   */
  let { video, game = false, onlock }: { video: HTMLVideoElement | undefined; game?: boolean; onlock?: (locked: boolean) => void } =
    $props()

  let el = $state<HTMLDivElement>()
  let raf = 0
  let pendingMove: [number, number] | null = null
  const BUTTONS = ['left', 'middle', 'right'] as const
  const held = new Set<(typeof BUTTONS)[number]>()

  // modo jogo
  let locked = $state(false)
  let accX = 0
  let accY = 0

  const win = (): Window => el?.ownerDocument.defaultView ?? window
  const doc = (): Document => el?.ownerDocument ?? document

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

  // Envio no máximo uma vez por quadro (movimento absoluto ou soma dos deslocamentos).
  function flush(): void {
    raf = 0
    if (game) {
      const dx = Math.trunc(accX)
      const dy = Math.trunc(accY)
      if (dx || dy) {
        // Guarda a fração que sobrou para movimentos lentos não se perderem.
        accX -= dx
        accY -= dy
        session.sendControlInput({ t: 'rel', dx, dy })
      }
      return
    }
    if (!pendingMove) return
    session.sendControlInput({ t: 'move', x: pendingMove[0], y: pendingMove[1] })
    pendingMove = null
  }

  function schedule(): void {
    if (!raf) raf = win().requestAnimationFrame(flush)
  }

  function move(e: PointerEvent): void {
    if (game) {
      if (!locked) return
      const k = settings.value.control.gameSensitivity
      accX += e.movementX * k
      accY += e.movementY * k
      schedule()
      return
    }
    const p = norm(e)
    if (!p) return
    pendingMove = p
    schedule()
  }

  async function lock(): Promise<void> {
    if (!el) return
    try {
      // unadjustedMovement: deslocamento "cru", sem a aceleração do Windows de quem controla.
      await (el.requestPointerLock as (o?: { unadjustedMovement?: boolean }) => Promise<void>)({ unadjustedMovement: true })
    } catch {
      try {
        await el.requestPointerLock()
      } catch {
        /* recusado */
      }
    }
  }

  function down(e: PointerEvent): void {
    const b = BUTTONS[e.button]
    if (!b) return
    e.preventDefault()
    if (game) {
      // O primeiro clique só prende o cursor (não clica no jogo).
      if (!locked) {
        void lock()
        return
      }
      held.add(b)
      session.sendControlInput({ t: 'button', x: 0, y: 0, b, down: true, rel: true })
      return
    }
    const p = norm(e)
    if (!p) return
    el?.setPointerCapture(e.pointerId)
    held.add(b)
    session.sendControlInput({ t: 'button', x: p[0], y: p[1], b, down: true })
  }

  function up(e: PointerEvent): void {
    const b = BUTTONS[e.button]
    if (!b || !held.has(b)) return
    held.delete(b)
    if (game) {
      session.sendControlInput({ t: 'button', x: 0, y: 0, b, down: false, rel: true })
      return
    }
    // Soltar fora do vídeo ainda solta o botão lá (usa a borda mais próxima).
    const p = norm(e) ?? pendingMove ?? [0.5, 0.5]
    session.sendControlInput({ t: 'button', x: p[0], y: p[1], b, down: false })
  }

  function releaseAll(): void {
    for (const b of held) {
      session.sendControlInput(
        game
          ? { t: 'button', x: 0, y: 0, b, down: false, rel: true }
          : { t: 'button', x: pendingMove?.[0] ?? 0.5, y: pendingMove?.[1] ?? 0.5, b, down: false }
      )
    }
    held.clear()
  }

  // Estado do cursor preso (Esc solta: aí os botões apertados são soltos lá também).
  $effect(() => {
    const d = doc()
    const change = (): void => {
      const now = d.pointerLockElement === el
      if (locked && !now) releaseAll()
      locked = now
      onlock?.(now)
    }
    d.addEventListener('pointerlockchange', change)
    return () => d.removeEventListener('pointerlockchange', change)
  })

  // Saiu do modo jogo (ou a camada sumiu): solta o cursor.
  $effect(() => {
    if (!game && locked) doc().exitPointerLock()
  })

  // Roda do mouse precisa de listener não-passivo para impedir a rolagem da página.
  $effect(() => {
    const node = el
    if (!node) return
    const wheel = (e: WheelEvent): void => {
      e.preventDefault()
      // Windows: 120 por "dente" da roda. Chromium entrega ~100 px por dente.
      const k = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1.2
      const dy = Math.round(-e.deltaY * k)
      const dx = Math.round(e.deltaX * k)
      if (game) {
        if (locked) session.sendControlInput({ t: 'wheel', x: 0, y: 0, dy, dx, rel: true })
        return
      }
      const p = norm(e)
      if (!p) return
      session.sendControlInput({ t: 'wheel', x: p[0], y: p[1], dy, dx })
    }
    node.addEventListener('wheel', wheel, { passive: false })
    return () => node.removeEventListener('wheel', wheel)
  })

  $effect(() => () => {
    releaseAll()
    if (raf) win().cancelAnimationFrame(raf)
    if (doc().pointerLockElement === el) doc().exitPointerLock()
  })
</script>

<div
  bind:this={el}
  class="control-layer"
  class:game
  class:locked
  role="application"
  aria-label="Controle remoto do mouse"
  onpointermove={move}
  onpointerdown={down}
  onpointerup={up}
  onpointercancel={up}
  oncontextmenu={(e) => e.preventDefault()}
  ondblclick={(e) => e.stopPropagation()}
>
  {#if game && !locked}
    <div class="lock-hint">🎮 Modo jogo — clique aqui para prender o mouse · <b>Esc</b> solta</div>
  {/if}
</div>

<style>
  .control-layer {
    position: absolute;
    inset: 0;
    z-index: 1;
    cursor: default;
    touch-action: none;
  }
  .control-layer.game {
    cursor: pointer;
  }
  .control-layer.locked {
    cursor: none;
  }
  .lock-hint {
    position: absolute;
    left: 50%;
    bottom: 14px;
    transform: translateX(-50%);
    padding: 6px 14px;
    border-radius: 999px;
    font-size: 12px;
    white-space: nowrap;
    color: #fff;
    background: rgba(8, 8, 14, 0.55);
    border: 1px solid rgba(255, 255, 255, 0.15);
    pointer-events: none;
  }
  .lock-hint b {
    color: #fde68a;
  }
</style>
