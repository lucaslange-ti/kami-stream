import {
  app,
  BrowserWindow,
  desktopCapturer,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  screen,
  session,
  shell,
  Tray,
  type DesktopCapturerSource
} from 'electron'
import { join, resolve } from 'node:path'
import http from 'node:http'
import { settings } from './settings'
import { host, mintToken } from './host'
import { AudioCapture, nativeSys, sys } from './native'
import { registerHotkeys, type HotkeyStatus } from './hotkeys'
import { discovery, type Announce } from './net/discovery'
import {
  applyOverlaySettings,
  applyRegion,
  attachOverlayWindow,
  attachPopoutWindow,
  popoutWindowOptions,
  finishRegion,
  refreshDrawConfig,
  selectRegion,
  onOverlayState,
  overlayState,
  overlayWindowOptions,
  sendToDrawLayer,
  startDrawTarget,
  stopDrawTarget,
  toggleOverlaysLocked,
  toggleOverlaysVisible,
  updateOverlay
} from './overlays'
import { installUpdateNow, startUpdater, updateReady } from './updater'
import { handleAssetProtocol, handleEmojiProtocol, precacheEmojis, registerEmojiScheme } from './emojis'
import { applyControlInput, handleEscPress, onControlEscape, releaseControlInput, setControlActive } from './control'
import {
  displayName,
  LOBBY_ROOM,
  parseJoinLink,
  type NearbyInvite,
  type NearbyPeer,
  ROOM_CODE_RE,
  roomName,
  type CaptureSource,
  type ConnectInfo,
  type DeepPartial,
  type DrawMessage,
  type HotkeyAction,
  type JoinLink,
  type ControlInput,
  type OverlayOptions,
  type Region,
  type Settings,
  type ShareTarget
} from '../shared/types'

// Captura e codificação com prioridade em fluidez/qualidade.
app.commandLine.appendSwitch(
  'enable-features',
  'AllowWgcScreenCapturer,AllowWgcWindowCapturer,AllowWgcZeroHz,MediaFoundationAV1Encoding,PlatformHEVCEncoderSupport,WebRtcAllowH265Send,WebRtcAllowH265Receive'
)
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
app.commandLine.appendSwitch('force-high-performance-gpu')
// A versão de desenvolvimento usa outro ID: senão o Windows associa o app instalado ao atalho
// "Electron.lnk" que o Electron cria em dev, e a barra de tarefas mostra o ícone do Electron.
app.setAppUserModelId(app.isPackaged ? 'com.kami.stream' : 'com.kami.stream.dev')

const PROTOCOL = 'kamistream'
let mainWin: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false
/** A interface está numa sala (não instala atualização ao fechar a janela no meio de uma chamada). */
let inRoom = false
let pendingLink: JoinLink | null = null
let selectedSource: string | null = null
let hotkeyStatus: HotkeyStatus = {}
let shareTarget: ShareTarget | null = null
let privacyTimer: NodeJS.Timeout | null = null
let privacyAuto = false
let isLive = false

// ───────────── instância única + links kamistream:// ─────────────

registerEmojiScheme()

if (!app.requestSingleInstanceLock()) {
  app.quit()
  process.exit(0)
}

if (process.defaultApp && process.argv.length >= 2) {
  app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [resolve(process.argv[1])])
} else {
  app.setAsDefaultProtocolClient(PROTOCOL)
}

function linkFromArgv(argv: string[]): JoinLink | null {
  const raw = argv.find((a) => a.toLowerCase().startsWith(`${PROTOCOL}://`))
  return raw ? parseJoinLink(raw) : null
}

function handleLink(link: JoinLink | null): void {
  if (!link) return
  if (mainWin && !mainWin.webContents.isLoading()) mainWin.webContents.send('app:link', link)
  else pendingLink = link
  showMain()
}

app.on('second-instance', (_e, argv) => {
  const link = linkFromArgv(argv)
  if (link) handleLink(link)
  else showMain()
})

pendingLink = linkFromArgv(process.argv)

// ───────────── janelas ─────────────

function iconPath(): string {
  return app.isPackaged ? join(process.resourcesPath, 'icon.png') : join(app.getAppPath(), 'build', 'icon.png')
}

function send(channel: string, ...args: unknown[]): void {
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send(channel, ...args)
}

function showMain(): void {
  if (!mainWin) return
  if (mainWin.isMinimized()) mainWin.restore()
  mainWin.show()
  mainWin.focus()
}

function applyWindowLook(win: BrowserWindow, s: Settings): void {
  win.setBackgroundMaterial(s.app.mica ? 'mica' : 'none')
  win.setBackgroundColor(s.app.mica ? '#00000000' : '#0d0d14')
  win.setContentProtection(s.app.hideFromCapture)
}

// ───────────── ping ao clicar (anfitrião) ─────────────

let clickHookOn = false
let lastClickAt = 0

async function updateClickHook(): Promise<void> {
  const want = !!shareTarget && settings.get().drawing.hostClickPing
  if (want === clickHookOn) return
  clickHookOn = want
  await nativeSys.mouseHook(want).catch(() => (clickHookOn = false))
}

/** Converte um clique (pixels físicos da tela) em coordenadas 0..1 dentro do que está sendo transmitido. */
async function onHostClick(px: number, py: number): Promise<void> {
  const target = shareTarget
  if (!target) return
  const now = Date.now()
  if (now - lastClickAt < 120) return
  lastClickAt = now
  let rect: { x: number; y: number; width: number; height: number } | null = null
  if (target.kind === 'screen') {
    const display = screen.getAllDisplays().find((d) => String(d.id) === target.displayId) ?? screen.getPrimaryDisplay()
    rect = screen.dipToScreenRect(null, applyRegion(display.bounds, target.region))
  } else {
    const r = await nativeSys.windowRect(target.sourceId.split(':')[1]).catch(() => null)
    if (r?.exists && !r.minimized) rect = { x: r.x, y: r.y, width: r.w, height: r.h }
  }
  if (!rect || rect.width <= 0 || rect.height <= 0) return
  const x = (px - rect.x) / rect.width
  const y = (py - rect.y) / rect.height
  if (x < 0 || y < 0 || x > 1 || y > 1) return
  send('share:hostClick', { x, y })
}

// ───────────── descoberta na rede local / Radmin ─────────────

function myAnnounce(): Announce {
  const s = settings.get()
  const hosting = s.server.mode === 'host' && host.running
  return {
    id: s.profile.clientId,
    name: displayName(s.profile.name),
    host: hosting,
    port: s.server.port,
    invite: hosting ? s.server.hostInvite : undefined,
    server: s.server.mode === 'client' && s.server.address ? { address: s.server.address, invite: s.server.invite } : undefined
  }
}

function applyDiscovery(): void {
  if (settings.get().app.lanDiscovery) {
    if (!discoveryOn) discovery.start(myAnnounce)
    discoveryOn = true
  } else {
    discovery.stop()
    discoveryOn = false
  }
}
let discoveryOn = false

discovery.on('peers', (peers: NearbyPeer[]) => send('discovery:peers', peers))
discovery.on('invite', (inv: NearbyInvite) => {
  send('discovery:invite', inv)
  if (Notification.isSupported() && !(mainWin?.isFocused() ?? false)) {
    const n = new Notification({ title: 'Kami Stream', body: `${inv.name} convidou você para o servidor dele.`, icon: iconPath() })
    n.on('click', showMain)
    n.show()
  }
})

sys.onEvent = (msg) => {
  if (msg.event === 'click') void onHostClick(Number(msg.x), Number(msg.y))
  else if (msg.event === 'esc') handleEscPress()
}
onControlEscape(() => send('control:escape'))

function createMainWindow(): void {
  const s = settings.get()
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 420,
    minHeight: 560,
    show: false,
    title: 'Kami Stream',
    icon: iconPath(),
    backgroundColor: s.app.mica ? '#00000000' : '#0d0d14',
    backgroundMaterial: s.app.mica ? 'mica' : 'none',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#e8e6f3', height: 44 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      backgroundThrottling: false,
      spellcheck: false
    }
  })
  mainWin = win
  applyWindowLook(win, s)

  win.webContents.setWindowOpenHandler(({ frameName }) => {
    if (frameName.startsWith('kami-overlay')) {
      return { action: 'allow', overrideBrowserWindowOptions: overlayWindowOptions(frameName) }
    }
    if (frameName.startsWith('kami-window')) {
      return { action: 'allow', overrideBrowserWindowOptions: popoutWindowOptions(iconPath(), frameName) }
    }
    return { action: 'deny' }
  })
  win.webContents.on('did-create-window', (child, { frameName }) => {
    if (frameName.startsWith('kami-overlay')) attachOverlayWindow(child, frameName)
    else if (frameName.startsWith('kami-window')) attachPopoutWindow(child, frameName)
  })
  win.webContents.on('will-navigate', (e) => e.preventDefault())

  win.on('ready-to-show', () => {
    if (!process.argv.includes('--hidden')) win.show()
  })
  win.on('close', (e) => {
    // Há atualização baixada e ninguém está numa sala: fechar a janela instala e encerra o app.
    if (!quitting && updateReady() && !inRoom && !shareTarget) {
      e.preventDefault()
      quitting = true
      installUpdateNow()
      return
    }
    if (!quitting && settings.get().app.closeToTray) {
      e.preventDefault()
      win.hide()
    }
  })
  win.on('closed', () => {
    mainWin = null
  })
  win.webContents.on('did-finish-load', () => {
    if (pendingLink) {
      win.webContents.send('app:link', pendingLink)
      pendingLink = null
    }
  })

  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

function createTray(): void {
  const img = nativeImage.createFromPath(iconPath())
  tray = new Tray(img.isEmpty() ? img : img.resize({ width: 16, height: 16 }))
  tray.setToolTip('Kami Stream')
  tray.on('click', showMain)
  refreshTray()
}

function refreshTray(): void {
  if (!tray) return
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Abrir Kami Stream', click: showMain },
      { label: isLive ? 'Parar transmissão' : 'Iniciar transmissão', click: () => triggerHotkey('toggleShare') },
      { type: 'separator' },
      {
        label: 'Sair',
        click: () => {
          quitting = true
          app.quit()
        }
      }
    ])
  )
}

// ───────────── atalhos ─────────────

function triggerHotkey(action: HotkeyAction): void {
  if (action === 'overlayLock') toggleOverlaysLocked()
  else if (action === 'overlayVisible') toggleOverlaysVisible()
  else if (action === 'toggleShare' && mainWin && !mainWin.isDestroyed()) {
    // Executa como gesto do usuário: o Chromium só libera getDisplayMedia assim.
    void mainWin.webContents
      .executeJavaScript(`window.__kamiHotkey && window.__kamiHotkey('toggleShare')`, true)
      .catch(() => send('hotkey', action))
    if (!isLive) showMain()
  } else send('hotkey', action)
}

function applyHotkeys(): void {
  hotkeyStatus = registerHotkeys(settings.get(), triggerHotkey)
  send('hotkeys:status', hotkeyStatus)
}

// ───────────── privacidade automática ─────────────

function updatePrivacyWatcher(): void {
  if (privacyTimer) clearInterval(privacyTimer)
  privacyTimer = null
  const p = settings.get().privacy
  const apps = p.apps.map((a) => a.toLowerCase())
  const active = !!shareTarget && shareTarget.kind === 'screen' && p.autoEnabled && apps.length > 0
  if (!active) {
    if (privacyAuto) {
      privacyAuto = false
      send('privacy:auto', false)
    }
    return
  }
  privacyTimer = setInterval(async () => {
    try {
      const fg = await nativeSys.foreground()
      const hit = apps.includes(fg.exe.toLowerCase())
      if (hit !== privacyAuto) {
        privacyAuto = hit
        send('privacy:auto', hit)
      }
    } catch {
      /* ignora */
    }
  }, 400)
}

// ───────────── servidor ─────────────

async function applyServerMode(): Promise<void> {
  const s = settings.get().server
  if (s.mode === 'host') await host.start()
  else {
    await host.stop()
    host.status = { ...host.status, mode: 'client' }
    send('server:status', host.status)
  }
}

function postJson(url: string, body: unknown): Promise<{ status: number; data: Record<string, unknown> }> {
  return new Promise((resolvePromise, reject) => {
    const payload = JSON.stringify(body)
    const req = http.request(
      url,
      { method: 'POST', timeout: 6000, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } },
      (res) => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', (c) => (text += c))
        res.on('end', () => {
          try {
            resolvePromise({ status: res.statusCode ?? 0, data: JSON.parse(text) as Record<string, unknown> })
          } catch {
            reject(new Error('Resposta inválida do servidor'))
          }
        })
      }
    )
    req.on('timeout', () => req.destroy(new Error('O servidor não respondeu (tempo esgotado)')))
    req.on('error', reject)
    req.end(payload)
  })
}

async function connectInfo(room: string): Promise<ConnectInfo> {
  const s = settings.get()
  const name = s.profile.name.trim()
  if (s.server.mode === 'host') {
    if (!host.running) throw new Error('O servidor deste PC ainda não está ativo')
    if (room !== LOBBY_ROOM && !ROOM_CODE_RE.test(room)) throw new Error('Código de sala inválido')
    const target = room === LOBBY_ROOM ? LOBBY_ROOM : roomName(room)
    return { url: `ws://127.0.0.1:${s.server.port}`, token: await mintToken(s.profile.clientId, name, target) }
  }
  const address = s.server.address.trim()
  if (!address) throw new Error('Configure o endereço do servidor (ou cole um link de convite)')
  const base = /^https?:\/\//.test(address) ? address : `http://${address}`
  let res: { status: number; data: Record<string, unknown> }
  try {
    res = await postJson(`${base}/kami/token`, { invite: s.server.invite, identity: s.profile.clientId, name, room })
  } catch (e) {
    throw new Error(`Não foi possível falar com ${address}: ${(e as Error).message}`)
  }
  if (res.status !== 200) throw new Error(String(res.data.error ?? `Erro ${res.status}`))
  return { url: base.replace(/^http/, 'ws'), token: String(res.data.token) }
}

// ───────────── IPC ─────────────

let audioCapture: AudioCapture | null = null

function registerIpc(): void {
  ipcMain.handle('settings:get', () => settings.get())
  ipcMain.handle('settings:set', (_e, patch: DeepPartial<Settings>) => settings.update(patch))
  ipcMain.handle('settings:reset', (_e, keepServer: boolean) => settings.reset(!!keepServer))

  ipcMain.handle('sources:list', async (): Promise<CaptureSource[]> => {
    const sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: { width: 384, height: 216 },
      fetchWindowIcons: true
    })
    const ownTitles = new Set(BrowserWindow.getAllWindows().map((w) => w.getTitle()))
    const list: CaptureSource[] = sources
      .filter((src) => !(src.id.startsWith('window:') && ownTitles.has(src.name)))
      .map((src) => ({
        id: src.id,
        name: src.name,
        kind: src.id.startsWith('screen:') ? 'screen' : 'window',
        thumbnail: src.thumbnail.isEmpty() ? '' : src.thumbnail.toDataURL(),
        icon: src.appIcon && !src.appIcon.isEmpty() ? src.appIcon.toDataURL() : null,
        displayId: src.display_id
      }))
    const hwnds = list.filter((s) => s.kind === 'window').map((s) => s.id.split(':')[1])
    if (hwnds.length) {
      try {
        const { items } = await nativeSys.windowProcesses(hwnds)
        const byHwnd = new Map(items.map((i) => [i.hwnd, i.exe]))
        for (const s of list) if (s.kind === 'window') s.exe = byHwnd.get(s.id.split(':')[1])
      } catch {
        /* sem nomes de processo */
      }
    }
    return list
  })
  ipcMain.handle('sources:select', (_e, id: string) => {
    selectedSource = id
  })

  ipcMain.handle('audio:start', async (_e, opts: { sourceId: string }) => {
    const s = settings.get()
    let onlyPid: number | undefined
    if (opts.sourceId.startsWith('window:') && s.audio.windowAppOnly) {
      try {
        const { items } = await nativeSys.windowProcesses([opts.sourceId.split(':')[1]])
        onlyPid = items[0]?.pid
      } catch {
        onlyPid = undefined
      }
    }
    audioCapture ??= new AudioCapture(
      (pcm) => send('audio:pcm', pcm),
      (msg) => console.log(msg)
    )
    audioCapture.start({ ignoreApps: s.audio.ignoreEnabled ? s.audio.ignoreApps : [], onlyPid })
  })
  ipcMain.handle('audio:stop', () => audioCapture?.stop())

  ipcMain.handle('sys:audioApps', async () => (await nativeSys.audioApps()).items)
  ipcMain.handle('sys:processes', async () => (await nativeSys.processes()).items)

  ipcMain.handle('server:status', () => host.status)
  ipcMain.handle('server:restart', () => applyServerMode())
  ipcMain.handle('server:connect', (_e, room: string) => connectInfo(room))

  ipcMain.handle('share:started', (_e, target: ShareTarget) => {
    shareTarget = target
    isLive = true
    refreshTray()
    startDrawTarget(target)
    updatePrivacyWatcher()
    void updateClickHook()
  })
  ipcMain.handle('share:stopped', () => {
    shareTarget = null
    releaseControlInput()
    setControlActive(null, null)
    isLive = false
    refreshTray()
    stopDrawTarget()
    audioCapture?.stop()
    updatePrivacyWatcher()
    void updateClickHook()
  })
  ipcMain.on('draw:local', (_e, msg: DrawMessage) => sendToDrawLayer(msg))
  ipcMain.on('control:input', (_e, msg: ControlInput) => void applyControlInput(shareTarget, msg))
  ipcMain.on('control:release', () => releaseControlInput())
  ipcMain.on('control:active', (_e, who: string | null) => setControlActive(shareTarget, who))
  ipcMain.handle('region:select', (_e, displayId: string) => selectRegion(displayId, mainWin))
  ipcMain.on('region:done', (_e, region: Region | null) => {
    const valid =
      region && [region.x, region.y, region.w, region.h].every((n) => Number.isFinite(n)) && region.w > 0.01 && region.h > 0.01
    finishRegion(valid ? region : null)
  })

  ipcMain.handle('overlay:update', (_e, frame: string, opts: OverlayOptions) => updateOverlay(frame, opts))
  ipcMain.handle('overlay:state', () => overlayState())

  ipcMain.handle('hotkeys:status', () => hotkeyStatus)
  ipcMain.handle('hotkeys:suspend', (_e, suspend: boolean) => {
    // Enquanto o usuário grava um atalho novo, os globais não podem disparar.
    if (suspend) {
      registerHotkeys({ ...settings.get(), hotkeys: {} as Settings['hotkeys'] }, triggerHotkey)
    } else applyHotkeys()
  })

  ipcMain.handle('app:notify', (_e, n: { title: string; body: string; data?: unknown }) => {
    if (!Notification.isSupported()) return
    const notification = new Notification({ title: n.title, body: n.body, icon: iconPath(), silent: false })
    notification.on('click', () => {
      showMain()
      if (n.data) send('notify:click', n.data)
    })
    notification.show()
  })
  ipcMain.handle('app:info', () => ({ version: app.getVersion(), pid: process.pid }))
  ipcMain.handle('app:show', () => showMain())
  ipcMain.on('app:inRoom', (_e, value: boolean) => {
    inRoom = !!value
  })
  ipcMain.handle('app:updateReady', () => updateReady())
  ipcMain.handle('discovery:peers', () => discovery.list())
  ipcMain.handle('discovery:invite', (_e, ip: string) => {
    const a = myAnnounce()
    if (!a.host) return false
    discovery.invite(ip, a)
    return true
  })
  ipcMain.handle('app:openExternal', (_e, url: string) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url)
  })
  ipcMain.handle('app:openLogs', () => shell.openPath(join(app.getPath('userData'), 'server')))
}

// ───────────── reações a mudanças de configuração ─────────────

settings.on('changed', (now: Settings, before: Settings) => {
  send('settings:changed', now)
  if (mainWin) applyWindowLook(mainWin, now)
  applyOverlaySettings()
  if (now.drawing.hostClickPing !== before.drawing.hostClickPing) void updateClickHook()
  if (now.app.lanDiscovery !== before.app.lanDiscovery) applyDiscovery()
  if (JSON.stringify(now.hotkeys) !== JSON.stringify(before.hotkeys)) applyHotkeys()
  if (JSON.stringify(now.privacy) !== JSON.stringify(before.privacy)) updatePrivacyWatcher()
  if (now.drawing.fadeSeconds !== before.drawing.fadeSeconds) {
    refreshDrawConfig()
  }
  if (now.drawing.allowOnMyScreen !== before.drawing.allowOnMyScreen) {
    if (shareTarget) startDrawTarget(shareTarget)
    else stopDrawTarget()
  }
  if (now.app.startWithWindows !== before.app.startWithWindows && app.isPackaged) {
    app.setLoginItemSettings({ openAtLogin: now.app.startWithWindows, args: ['--hidden'] })
  }
  const serverKeys: (keyof Settings['server'])[] = ['mode', 'port', 'rtcTcpPort', 'rtcUdpPort', 'upnp', 'publicAddress', 'hostInvite']
  if (serverKeys.some((k) => now.server[k] !== before.server[k])) void applyServerMode()
})

host.on('status', (status) => send('server:status', status))
onOverlayState((state) => send('overlay:state', state))

// ───────────── ciclo de vida ─────────────

app.whenReady().then(() => {
  settings.load()

  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(['media', 'display-capture', 'notifications', 'fullscreen', 'clipboard-sanitized-write', 'pointerLock'].includes(permission))
  })
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources: DesktopCapturerSource[] = await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 0, height: 0 }
      })
      const chosen = sources.find((s) => s.id === selectedSource)
      if (chosen) callback({ video: chosen })
      else callback({})
    } catch {
      callback({})
    }
  })

  handleEmojiProtocol()
  handleAssetProtocol()
  registerIpc()
  createMainWindow()
  createTray()
  applyHotkeys()
  void applyServerMode()
  applyDiscovery()
  startUpdater((version) => send('app:updateReady', version))
  setTimeout(() => void precacheEmojis(), 8000)
})

app.on('before-quit', () => {
  quitting = true
})

app.on('will-quit', (e) => {
  if ((app as unknown as { __cleaned?: boolean }).__cleaned) return
  e.preventDefault()
  ;(app as unknown as { __cleaned?: boolean }).__cleaned = true
  audioCapture?.stop()
  stopDrawTarget()
  discovery.stop()
  sys.dispose()
  void host.stop().finally(() => app.quit())
})

app.on('window-all-closed', () => {
  if (quitting) app.quit()
})
