import { kami } from './api'
import { settings } from './settings.svelte'

/**
 * Sobreposição: uma janela sempre-no-topo, sem moldura e redimensionável que mostra uma transmissão.
 * É aberta com window.open no mesmo processo da interface, então o vídeo é decodificado uma vez só.
 */

const OVERLAY_CSS = `
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; background: #000; overflow: hidden; font-family: "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; color: #fff; user-select: none; }
  .drag { position: fixed; inset: 0; cursor: grab; }
  .drag:active { cursor: grabbing; }
  video { position: fixed; inset: 0; width: 100%; height: 100%; object-fit: contain; background: #000; pointer-events: none; }
  .name { position: fixed; left: 10px; top: 10px; padding: 3px 9px; border-radius: 999px; font-size: 12px; font-weight: 600;
          background: rgba(10,10,16,.6); backdrop-filter: blur(8px); border: 1px solid rgba(255,255,255,.12); pointer-events: none; }
  .privacy { position: fixed; inset: 0; display: none; place-items: center; text-align: center; background: #0b0b12; font-size: 14px; color: #cfcbe3; }
  .privacy.on { display: grid; }
  .bar { position: fixed; left: 50%; bottom: 10px; transform: translate(-50%, 8px); display: flex; gap: 6px; align-items: center;
         padding: 6px 8px; border-radius: 12px; background: rgba(14,14,22,.78); backdrop-filter: blur(12px);
         border: 1px solid rgba(255,255,255,.12); opacity: 0; transition: opacity .15s, transform .15s; max-width: calc(100% - 16px); }
  body:hover .bar { opacity: 1; transform: translate(-50%, 0); }
  button { background: transparent; border: 0; color: #e8e6f3; width: 30px; height: 30px; border-radius: 8px;
           display: grid; place-items: center; cursor: pointer; }
  button:hover { background: rgba(255,255,255,.12); }
  button.on { color: #c4b5fd; background: rgba(139,92,246,.22); }
  input[type=range] { width: 90px; accent-color: #8b5cf6; }
  svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  .hint { font-size: 11px; color: #a7a3bd; padding: 0 4px; white-space: nowrap; }
`

const ICONS = {
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  ratio: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10v4M18 10v4"/>',
  opacity: '<circle cx="12" cy="12" r="9"/><path d="M12 3v18" /><path d="M12 7h5M12 11h8M12 15h7"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>'
}

interface OpenOverlay {
  win: Window
  video: HTMLVideoElement
  privacy: HTMLElement
  timer: ReturnType<typeof setInterval>
}

const open = new Map<string, OpenOverlay>()

export function frameNameFor(key: string): string {
  return 'kami-overlay-' + key.replace(/[^\w-]/g, '_')
}

export function isOverlayOpen(key: string): boolean {
  const o = open.get(frameNameFor(key))
  return !!o && !o.win.closed
}

export function openOverlay(
  key: string,
  track: MediaStreamTrack,
  title: string,
  onClosed: () => void,
  mirror = false
): boolean {
  const frame = frameNameFor(key)
  const existing = open.get(frame)
  if (existing && !existing.win.closed) return true

  const win = window.open('about:blank', frame)
  if (!win) return false
  const doc = win.document
  doc.title = `${title} — Kami Stream`

  const style = doc.createElement('style')
  style.textContent = OVERLAY_CSS
  doc.head.appendChild(style)

  const video = doc.createElement('video')
  video.autoplay = true
  video.muted = true
  video.playsInline = true
  video.srcObject = new MediaStream([track])
  if (mirror) video.style.transform = 'scaleX(-1)'
  doc.body.appendChild(video)

  // Arraste manual (a região de arrasto nativa impediria o hover dos controles).
  const drag = doc.createElement('div')
  drag.className = 'drag'
  doc.body.appendChild(drag)
  drag.title = settings.value.overlay.clickOpensApp ? 'Arraste para mover · clique para abrir o Kami Stream' : 'Arraste para mover'
  let dragStart: { mx: number; my: number; wx: number; wy: number } | null = null
  let moved = false
  let raf = 0
  drag.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    drag.setPointerCapture(e.pointerId)
    dragStart = { mx: e.screenX, my: e.screenY, wx: win.screenX, wy: win.screenY }
    moved = false
  })
  drag.addEventListener('pointermove', (e) => {
    if (!dragStart) return
    const dx = e.screenX - dragStart.mx
    const dy = e.screenY - dragStart.my
    if (!moved && Math.hypot(dx, dy) < 4) return
    moved = true
    const x = dragStart.wx + dx
    const y = dragStart.wy + dy
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(() => void kami.overlay.update(frame, { position: [x, y] }))
  })
  drag.addEventListener('pointerup', () => {
    // Clique simples (sem arrastar) traz a janela principal de volta.
    if (dragStart && !moved && settings.value.overlay.clickOpensApp) void kami.app.show()
    dragStart = null
  })
  drag.addEventListener('pointercancel', () => {
    dragStart = null
  })

  const privacy = doc.createElement('div')
  privacy.className = 'privacy'
  privacy.textContent = '🔒 Transmissão pausada por privacidade'
  doc.body.appendChild(privacy)

  if (settings.value.overlay.showName) {
    const name = doc.createElement('div')
    name.className = 'name'
    name.textContent = title
    doc.body.appendChild(name)
  }

  const bar = doc.createElement('div')
  bar.className = 'bar'
  const button = (icon: string, tip: string, onClick: (b: HTMLButtonElement) => void): HTMLButtonElement => {
    const b = doc.createElement('button')
    b.title = tip
    b.innerHTML = `<svg viewBox="0 0 24 24">${icon}</svg>`
    b.addEventListener('click', () => onClick(b))
    bar.appendChild(b)
    return b
  }

  const opacityIcon = doc.createElement('span')
  opacityIcon.innerHTML = `<svg viewBox="0 0 24 24" style="opacity:.8">${ICONS.opacity}</svg>`
  opacityIcon.title = 'Opacidade'
  bar.appendChild(opacityIcon)
  const slider = doc.createElement('input')
  slider.type = 'range'
  slider.min = '15'
  slider.max = '100'
  slider.value = String(Math.round(settings.value.overlay.opacity * 100))
  slider.title = 'Opacidade'
  slider.addEventListener('input', () => void kami.overlay.update(frame, { opacity: Number(slider.value) / 100 }))
  bar.appendChild(slider)

  let keepAspect = settings.value.overlay.keepAspect
  const applyAspect = (): void => {
    const ratio = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : null
    void kami.overlay.update(frame, { aspect: keepAspect ? ratio : null })
  }
  const aspectBtn = button(ICONS.ratio, 'Manter proporção do vídeo', (b) => {
    keepAspect = !keepAspect
    b.classList.toggle('on', keepAspect)
    applyAspect()
  })
  aspectBtn.classList.toggle('on', keepAspect)
  video.addEventListener('resize', applyAspect)

  button(ICONS.lock, 'Travar (cliques atravessam a janela). Destrave pelo atalho ou pelo app.', () => {
    void kami.overlay.update(frame, { locked: true })
  })
  const hint = doc.createElement('span')
  hint.className = 'hint'
  const hk = settings.value.hotkeys.overlayLock
  hint.textContent = hk.enabled ? `Destravar: ${hk.accelerator}` : ''
  bar.appendChild(hint)
  button(ICONS.close, 'Fechar sobreposição', () => win.close())
  doc.body.appendChild(bar)

  const timer = setInterval(() => {
    if (win.closed) {
      clearInterval(timer)
      open.delete(frame)
      onClosed()
    }
  }, 400)
  open.set(frame, { win, video, privacy, timer })
  return true
}

/** Troca o vídeo de uma sobreposição aberta (a pessoa religou a transmissão). */
export function updateOverlayTrack(key: string, track: MediaStreamTrack, mirror = false): void {
  const o = open.get(frameNameFor(key))
  if (!o || o.win.closed) return
  o.video.srcObject = new MediaStream([track])
  o.video.style.transform = mirror ? 'scaleX(-1)' : ''
}

export function setOverlayPrivacy(key: string, on: boolean): void {
  const o = open.get(frameNameFor(key))
  if (o && !o.win.closed) o.privacy.classList.toggle('on', on)
}

export function closeOverlay(key: string): void {
  const o = open.get(frameNameFor(key))
  if (o && !o.win.closed) o.win.close()
}

/** Fecha sobreposições cujas transmissões acabaram. */
export function pruneOverlays(activeKeys: Set<string>): void {
  for (const [frame, o] of open) {
    const key = [...activeKeys].find((k) => frameNameFor(k) === frame)
    if (!key && !o.win.closed) o.win.close()
  }
}
