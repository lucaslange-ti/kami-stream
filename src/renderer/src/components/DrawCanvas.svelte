<script lang="ts">
  import { onDestroy } from 'svelte'
  import { DrawLayer, videoContentRect } from '../lib/draw'
  import { session } from '../lib/session.svelte'
  import { settings } from '../lib/settings.svelte'
  import { displayName } from '../../../shared/types'
  import { EMOJI_BY_ID, emojiUrl } from '../../../shared/emojis'
  import { withUse } from '../lib/emojis'

  let {
    video,
    target,
    active,
    emoji = null
  }: {
    video: HTMLVideoElement | undefined
    target: string
    active: boolean
    /** Com um emoji escolhido, o clique cola o emoji em vez de desenhar. */
    emoji?: string | null
  } = $props()

  const emojiInfo = $derived(emoji ? (EMOJI_BY_ID.get(emoji) ?? null) : null)
  let ghost = $state<{ x: number; y: number; h: number } | null>(null)

  let canvas = $state<HTMLCanvasElement>()
  const layer = new DrawLayer()
  layer.onInvalidate = () => schedule()
  let raf = 0
  let width = 0
  let height = 0

  // O canvas pode estar numa janela separada: usa a janela dele (escala do monitor e quadros).
  const win = (): Window => canvas?.ownerDocument.defaultView ?? window

  $effect(() => {
    layer.fadeMs = settings.value.drawing.fadeSeconds * 1000
  })

  const unsubscribe = session.onDraw((msg) => {
    if (msg.t === 'clear' ? msg.to === target || msg.to === '*' : msg.to === target) {
      layer.apply(msg)
      schedule()
    }
  })
  onDestroy(() => {
    unsubscribe()
    if (raf) win().cancelAnimationFrame(raf)
  })

  $effect(() => {
    const el = canvas
    if (!el) return
    const ro = new ResizeObserver(() => {
      const dpr = win().devicePixelRatio || 1
      width = el.clientWidth
      height = el.clientHeight
      el.width = Math.round(width * dpr)
      el.height = Math.round(height * dpr)
      schedule()
    })
    ro.observe(el)
    return () => ro.disconnect()
  })

  function rect(): { x: number; y: number; width: number; height: number } {
    return video ? videoContentRect(video, width, height) : { x: 0, y: 0, width, height }
  }

  function frame(): void {
    raf = 0
    if (!canvas) return
    const ctx = canvas.getContext('2d')!
    const dpr = win().devicePixelRatio || 1
    const r = rect()
    const busy = layer.render(ctx, { x: r.x * dpr, y: r.y * dpr, width: r.width * dpr, height: r.height * dpr })
    if (busy) schedule()
  }

  function schedule(): void {
    if (!raf) raf = win().requestAnimationFrame(frame)
  }

  // ───── desenho com o mouse ─────

  let strokeId: string | null = null
  let pending: [number, number][] = []
  let downAt = 0
  let downPos: [number, number] = [0, 0]
  let moved = false
  let flushTimer: ReturnType<typeof setInterval> | null = null

  function norm(e: PointerEvent): [number, number] | null {
    const r = rect()
    const box = canvas!.getBoundingClientRect()
    const x = (e.clientX - box.left - r.x) / r.width
    const y = (e.clientY - box.top - r.y) / r.height
    if (x < 0 || y < 0 || x > 1 || y > 1) return null
    return [Math.round(x * 10000) / 10000, Math.round(y * 10000) / 10000]
  }

  function flush(end = false): void {
    if (!strokeId || (pending.length === 0 && !end)) return
    session.sendDraw({
      t: 'stroke',
      id: strokeId,
      to: target,
      from: session.me,
      c: settings.value.drawing.color,
      w: 5,
      p: pending,
      end
    })
    pending = []
  }

  function placeEmoji(e: PointerEvent): void {
    const p = norm(e)
    if (!p || !emojiInfo) return
    const s = settings.value.drawing.emojiSize
    const o = settings.value.drawing.emojiOpacity
    session.sendDraw({ t: 'emoji', id: session.newDrawId(), to: target, from: session.me, e: emojiInfo.id, x: p[0], y: p[1], s, o })
    void settings.set({ drawing: { emojiUsage: withUse(settings.value.drawing.emojiUsage, emojiInfo.id) } })
  }

  function hover(e: PointerEvent): void {
    if (!active || !emojiInfo || !canvas) {
      ghost = null
      return
    }
    const box = canvas.getBoundingClientRect()
    const r = rect()
    const inside = norm(e)
    ghost = inside ? { x: e.clientX - box.left, y: e.clientY - box.top, h: settings.value.drawing.emojiSize * r.height } : null
  }

  $effect(() => {
    if (!active || !emojiInfo) ghost = null
  })

  function down(e: PointerEvent): void {
    if (!active || e.button !== 0) return
    if (emojiInfo) {
      placeEmoji(e)
      return
    }
    const p = norm(e)
    if (!p) return
    canvas!.setPointerCapture(e.pointerId)
    strokeId = session.newDrawId()
    pending = [p]
    downAt = performance.now()
    downPos = [e.clientX, e.clientY]
    moved = false
    flushTimer = setInterval(() => flush(), 40)
  }

  function move(e: PointerEvent): void {
    hover(e)
    if (!strokeId) return
    if (!moved && Math.hypot(e.clientX - downPos[0], e.clientY - downPos[1]) > 4) {
      moved = true
    }
    if (!moved) return
    const p = norm(e)
    if (p) pending.push(p)
  }

  function up(e: PointerEvent): void {
    if (!strokeId) return
    if (flushTimer) clearInterval(flushTimer)
    flushTimer = null
    const quick = performance.now() - downAt < 350
    if (!moved && quick) {
      const p = norm(e) ?? pending[0]
      session.sendDraw({
        t: 'ping',
        id: strokeId,
        to: target,
        from: session.me,
        c: settings.value.drawing.color,
        x: p[0],
        y: p[1],
        name: displayName(settings.value.profile.name)
      })
    } else flush(true)
    strokeId = null
    pending = []
  }
</script>

<canvas
  bind:this={canvas}
  class:active
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  onpointerleave={() => (ghost = null)}
  class:emoji={!!emojiInfo}
></canvas>
{#if ghost && emojiInfo}
  <img
    class="ghost"
    src={emojiUrl(emojiInfo)}
    alt=""
    style:left="{ghost.x}px"
    style:top="{ghost.y}px"
    style:height="{ghost.h}px"
    style:opacity={settings.value.drawing.emojiOpacity * 0.8}
  />
{/if}

<style>
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    z-index: 1;
    pointer-events: none;
  }
  canvas.active {
    pointer-events: auto;
    cursor: crosshair;
  }
  canvas.active.emoji {
    cursor: copy;
  }
  /* Prévia do emoji seguindo o cursor (não recebe cliques). */
  .ghost {
    position: absolute;
    z-index: 2;
    transform: translate(-50%, -50%);
    pointer-events: none;
    width: auto;
  }
</style>
