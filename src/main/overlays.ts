import { BrowserWindow, screen, type Rectangle } from 'electron'
import { join } from 'node:path'
import { settings } from './settings'
import { nativeSys } from './native'
import type { DrawConfig, DrawMessage, OverlayOptions, OverlayState, Region, ShareTarget } from '../shared/types'

// ───────────── Sobreposições de transmissões (janelas abertas pela interface) ─────────────

const overlays = new Map<string, BrowserWindow>()
/** Posição de cada sobreposição (por pessoa + tipo), para reabrir no mesmo lugar. */
const boundsByFrame = new Map<string, Rectangle>()
let overlaysLocked = false
let overlaysVisible = true
let notify: (state: OverlayState) => void = () => undefined

export function onOverlayState(cb: (state: OverlayState) => void): void {
  notify = cb
}

export function overlayState(): OverlayState {
  return { locked: overlaysLocked, visible: overlaysVisible }
}

/** Opções para janelas abertas com window.open('…', 'kami-overlay-…'). */
export function overlayWindowOptions(frameName = ''): Electron.BrowserWindowConstructorOptions {
  const o = settings.get().overlay
  const b = boundsByFrame.get(frameName) ?? o.bounds
  const area = screen.getPrimaryDisplay().workArea
  const width = b?.width ?? 640
  const height = b?.height ?? 360
  return {
    width,
    height,
    x: b?.x ?? area.x + area.width - width - 24,
    y: b?.y ?? area.y + area.height - height - 24,
    minWidth: 160,
    minHeight: 90,
    frame: false,
    resizable: true,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    backgroundColor: '#000000',
    roundedCorners: true,
    title: 'Kami Stream — sobreposição',
    webPreferences: { backgroundThrottling: false }
  }
}

export function attachOverlayWindow(win: BrowserWindow, frameName: string): void {
  const o = settings.get().overlay
  overlays.set(frameName, win)
  win.setAlwaysOnTop(true, 'screen-saver')
  win.setVisibleOnAllWorkspaces(true)
  win.setContentProtection(settings.get().app.hideFromCapture)
  win.setOpacity(Math.min(1, Math.max(0.15, o.opacity)))
  if (o.startLocked || overlaysLocked) {
    overlaysLocked = true
    win.setIgnoreMouseEvents(true)
  }
  if (overlaysVisible) win.showInactive()

  let saveTimer: NodeJS.Timeout | null = null
  const saveBounds = (): void => {
    // Na memória na hora (a janela pode fechar a qualquer momento); no disco com atraso.
    if (!win.isDestroyed()) boundsByFrame.set(frameName, win.getBounds())
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      if (win.isDestroyed()) return
      boundsByFrame.set(frameName, win.getBounds())
      settings.update({ overlay: { bounds: win.getBounds() } })
    }, 600)
  }
  win.on('moved', saveBounds)
  win.on('resized', saveBounds)
  win.on('move', saveBounds)
  win.on('resize', saveBounds)
  // Fechou (ex.: a transmissão acabou): guarda a posição para reabrir no mesmo lugar.
  win.on('close', () => {
    if (!win.isDestroyed()) boundsByFrame.set(frameName, win.getBounds())
  })
  win.on('closed', () => {
    overlays.delete(frameName)
  })
  notify(overlayState())
}

export function updateOverlay(frameName: string, opts: OverlayOptions): void {
  const win = overlays.get(frameName)
  if (!win || win.isDestroyed()) return
  if (opts.opacity !== undefined) {
    const v = Math.min(1, Math.max(0.15, opts.opacity))
    win.setOpacity(v)
    settings.update({ overlay: { opacity: v } })
  }
  if (opts.aspect !== undefined) win.setAspectRatio(opts.aspect ?? 0)
  if (opts.position) {
    const [w, h] = win.getSize()
    win.setBounds({ x: Math.round(opts.position[0]), y: Math.round(opts.position[1]), width: w, height: h })
    boundsByFrame.set(frameName, win.getBounds())
  }
  if (opts.locked !== undefined) setOverlaysLocked(opts.locked)
}

export function setOverlaysLocked(locked: boolean): void {
  overlaysLocked = locked
  for (const win of overlays.values()) if (!win.isDestroyed()) win.setIgnoreMouseEvents(locked)
  notify(overlayState())
}

export function toggleOverlaysLocked(): void {
  setOverlaysLocked(!overlaysLocked)
}

export function toggleOverlaysVisible(): void {
  overlaysVisible = !overlaysVisible
  for (const win of overlays.values()) {
    if (win.isDestroyed()) continue
    if (overlaysVisible) win.showInactive()
    else win.hide()
  }
  notify(overlayState())
}

export function applyOverlaySettings(): void {
  const hide = settings.get().app.hideFromCapture
  for (const win of overlays.values()) if (!win.isDestroyed()) win.setContentProtection(hide)
  for (const win of popouts) if (!win.isDestroyed()) win.setContentProtection(hide)
}

// ───────────── Transmissão em janela separada (janela normal, com moldura) ─────────────

const popouts = new Set<BrowserWindow>()

/** Opções para janelas abertas com window.open('…', 'kami-window-…'). */
export function popoutWindowOptions(icon: string, frameName = ''): Electron.BrowserWindowConstructorOptions {
  const saved = boundsByFrame.get(frameName)
  const area = screen.getPrimaryDisplay().workArea
  const width = Math.min(1280, area.width - 80)
  const height = Math.min(760, area.height - 80)
  // Cada janela nova sai um pouco deslocada para não ficar exatamente em cima da anterior.
  const offset = (popouts.size % 6) * 28
  return {
    width,
    height,
    x: area.x + Math.round((area.width - width) / 2) + offset,
    y: area.y + Math.round((area.height - height) / 2) + offset,
    ...(saved ?? {}),
    minWidth: 320,
    minHeight: 200,
    frame: true,
    resizable: true,
    maximizable: true,
    fullscreenable: true,
    autoHideMenuBar: true,
    show: true,
    icon,
    backgroundColor: '#0d0d14',
    title: 'Kami Stream',
    webPreferences: { backgroundThrottling: false }
  }
}

export function attachPopoutWindow(win: BrowserWindow, frameName = ''): void {
  popouts.add(win)
  const remember = (): void => {
    if (!win.isDestroyed() && !win.isMaximized() && !win.isFullScreen()) boundsByFrame.set(frameName, win.getBounds())
  }
  win.on('move', remember)
  win.on('resize', remember)
  win.on('close', () => {
    if (!win.isDestroyed() && !win.isMaximized() && !win.isFullScreen()) boundsByFrame.set(frameName, win.getBounds())
  })
  win.setMenu(null)
  win.setContentProtection(settings.get().app.hideFromCapture)
  win.on('closed', () => popouts.delete(win))
}

// ───────────── Camada de desenho sobre a tela de quem transmite ─────────────

let drawWin: BrowserWindow | null = null
let trackTimer: NodeJS.Timeout | null = null
let target: ShareTarget | null = null
let lastBounds = ''

function loadPage(win: BrowserWindow, page: string, query: Record<string, string> = {}): void {
  if (process.env.ELECTRON_RENDERER_URL) {
    const qs = new URLSearchParams(query).toString()
    void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}/${page}${qs ? '?' + qs : ''}`)
  } else void win.loadFile(join(__dirname, '../renderer', page), { query })
}

const displayById = (id: string): Electron.Display =>
  screen.getAllDisplays().find((d) => String(d.id) === id) ?? screen.getPrimaryDisplay()

/** Recorta um retângulo (DIP) pela região normalizada. */
export function applyRegion<T extends Rectangle>(rect: T, region: Region | undefined): Rectangle {
  if (!region) return rect
  return {
    x: Math.round(rect.x + region.x * rect.width),
    y: Math.round(rect.y + region.y * rect.height),
    width: Math.round(region.w * rect.width),
    height: Math.round(region.h * rect.height)
  }
}

function ensureDrawWindow(): BrowserWindow {
  if (drawWin && !drawWin.isDestroyed()) return drawWin
  drawWin = new BrowserWindow({
    width: 800,
    height: 600,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    hasShadow: false,
    title: 'Kami Stream — desenhos',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      backgroundThrottling: false
    }
  })
  drawWin.setIgnoreMouseEvents(true)
  drawWin.setAlwaysOnTop(true, 'screen-saver')
  // Fica fora da captura: os amigos já veem os desenhos na própria tela deles.
  drawWin.setContentProtection(true)
  loadPage(drawWin, 'draw.html')
  drawWin.webContents.on('did-finish-load', () => sendToDrawLayer(drawConfig()))
  drawWin.on('closed', () => (drawWin = null))
  return drawWin
}

function drawConfig(): DrawConfig {
  // Moldura só quando a transmissão é uma área da tela (mostra o que está sendo capturado).
  return { t: 'config', fadeSeconds: settings.get().drawing.fadeSeconds, border: !!target?.region }
}

async function trackTarget(): Promise<void> {
  if (!target || !drawWin || drawWin.isDestroyed()) return
  let rect: Rectangle | null = null
  if (target.kind === 'screen') {
    rect = applyRegion(displayById(target.displayId).bounds, target.region)
  } else {
    const hwnd = target.sourceId.split(':')[1]
    try {
      const r = await nativeSys.windowRect(hwnd)
      if (r.exists && r.visible && !r.minimized && r.w > 0 && r.h > 0) {
        rect = screen.screenToDipRect(null, { x: r.x, y: r.y, width: r.w, height: r.h })
      }
    } catch {
      rect = null
    }
  }
  if (!drawWin || drawWin.isDestroyed()) return
  if (!rect) {
    if (drawWin.isVisible()) drawWin.hide()
    lastBounds = ''
    return
  }
  const key = `${rect.x},${rect.y},${rect.width},${rect.height}`
  if (key !== lastBounds) {
    drawWin.setBounds(rect)
    lastBounds = key
  }
  if (!drawWin.isVisible()) drawWin.showInactive()
}

export function startDrawTarget(t: ShareTarget): void {
  stopDrawTarget()
  // Com área da tela a camada também desenha a moldura, então existe mesmo sem desenhos permitidos.
  if (!settings.get().drawing.allowOnMyScreen && !t.region) return
  target = t
  ensureDrawWindow()
  void trackTarget()
  trackTimer = setInterval(() => void trackTarget(), t.kind === 'window' ? 200 : 2000)
}

export function stopDrawTarget(): void {
  target = null
  lastBounds = ''
  if (trackTimer) clearInterval(trackTimer)
  trackTimer = null
  if (drawWin && !drawWin.isDestroyed()) drawWin.close()
  drawWin = null
}

export function sendToDrawLayer(msg: DrawMessage | DrawConfig): void {
  if (drawWin && !drawWin.isDestroyed()) drawWin.webContents.send('draw:event', msg)
}

export function refreshDrawConfig(): void {
  sendToDrawLayer(drawConfig())
}

// ───────────── Seleção de área da tela ─────────────

let regionWin: BrowserWindow | null = null
let regionResolve: ((r: Region | null) => void) | null = null

/** Abre uma camada sobre a tela escolhida para o usuário arrastar um retângulo. */
export function selectRegion(displayId: string, mainWin: BrowserWindow | null): Promise<Region | null> {
  finishRegion(null)
  const display = displayById(displayId)
  const restoreMain = !!mainWin && mainWin.isVisible() && !mainWin.isMinimized()
  if (restoreMain) mainWin!.minimize() // deixa ver o que está por baixo

  return new Promise((resolve) => {
    regionResolve = (r) => {
      if (restoreMain && mainWin && !mainWin.isDestroyed()) {
        mainWin.restore()
        mainWin.focus()
      }
      resolve(r)
    }
    const win = new BrowserWindow({
      ...display.bounds,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      fullscreenable: false,
      hasShadow: false,
      show: false,
      title: 'Kami Stream — selecionar área',
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: true,
        contextIsolation: true
      }
    })
    regionWin = win
    win.setAlwaysOnTop(true, 'screen-saver')
    win.setBounds(display.bounds)
    loadPage(win, 'region.html', { scale: String(display.scaleFactor) })
    win.once('ready-to-show', () => {
      win.show()
      win.focus()
    })
    win.on('closed', () => {
      if (regionWin === win) regionWin = null
      finishRegion(null)
    })
  })
}

export function finishRegion(region: Region | null): void {
  const resolve = regionResolve
  regionResolve = null
  resolve?.(region)
  if (regionWin && !regionWin.isDestroyed()) regionWin.close()
  regionWin = null
}
