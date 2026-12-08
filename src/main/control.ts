import { BrowserWindow, screen } from 'electron'
import { settings } from './settings'
import { nativeSys } from './native'
import { applyRegion } from './overlays'
import { SCAN_CODES } from '../shared/keymap'
import type { ControlInput, ShareTarget } from '../shared/types'

/**
 * Controle remoto do lado de quem transmite: recebe entradas já validadas pela interface
 * (coordenadas 0..1 dentro do vídeo) e as aplica no Windows pelo auxiliar nativo.
 */

type Rect = { x: number; y: number; width: number; height: number }

let cachedRect: { rect: Rect | null; at: number; key: string } | null = null

/** Retângulo (pixels físicos) do que está sendo transmitido. Janelas são consultadas no máx. a cada 250 ms. */
async function targetRect(target: ShareTarget): Promise<Rect | null> {
  const key = target.sourceId + JSON.stringify(target.region ?? null)
  if (cachedRect && cachedRect.key === key && Date.now() - cachedRect.at < 250) return cachedRect.rect
  let rect: Rect | null = null
  if (target.kind === 'screen') {
    const display = screen.getAllDisplays().find((d) => String(d.id) === target.displayId) ?? screen.getPrimaryDisplay()
    rect = screen.dipToScreenRect(null, applyRegion(display.bounds, target.region))
  } else {
    const r = await nativeSys.windowRect(target.sourceId.split(':')[1]).catch(() => null)
    if (r?.exists && r.visible && !r.minimized && r.w > 0 && r.h > 0) rect = { x: r.x, y: r.y, width: r.w, height: r.h }
  }
  cachedRect = { rect, at: Date.now(), key }
  return rect
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, Number(v) || 0))

export async function applyControlInput(target: ShareTarget | null, msg: ControlInput): Promise<void> {
  // Só tela inteira: transmitindo uma janela/app, o controle remoto não é aceito.
  if (!target || target.kind !== 'screen') return
  const c = settings.get().control
  if (msg.t === 'key') {
    if (!c.allowKeyboard) return
    const sc = SCAN_CODES[msg.code]
    if (!sc) return
    nativeSys.input(`key ${sc[0]} ${sc[1] ? 1 : 0} ${msg.down ? 'down' : 'up'}`)
    return
  }
  if (!c.allowMouse) return
  // Modo jogo: sem posição na tela, só deslocamento/cliques (não precisa do retângulo).
  if (msg.t === 'rel') {
    const dx = Math.max(-3000, Math.min(3000, Math.round(Number(msg.dx) || 0)))
    const dy = Math.max(-3000, Math.min(3000, Math.round(Number(msg.dy) || 0)))
    if (dx || dy) nativeSys.input(`rel ${dx} ${dy}`)
    return
  }
  if (msg.t === 'button' && msg.rel) {
    const b = msg.b === 'right' || msg.b === 'middle' ? msg.b : 'left'
    nativeSys.input(`btn ${b} ${msg.down ? 'down' : 'up'}`)
    return
  }
  if (msg.t === 'wheel' && msg.rel) {
    const dy = Math.max(-1200, Math.min(1200, Math.round(Number(msg.dy) || 0)))
    const dx = Math.max(-1200, Math.min(1200, Math.round(Number(msg.dx) || 0)))
    nativeSys.input(`wheelrel ${dy} ${dx}`)
    return
  }
  const rect = await targetRect(target)
  if (!rect) return
  const x = Math.round(rect.x + clamp01(msg.x) * (rect.width - 1))
  const y = Math.round(rect.y + clamp01(msg.y) * (rect.height - 1))
  if (msg.t === 'move') nativeSys.input(`move ${x} ${y}`)
  else if (msg.t === 'button') {
    const b = msg.b === 'right' || msg.b === 'middle' ? msg.b : 'left'
    nativeSys.input(`button ${x} ${y} ${b} ${msg.down ? 'down' : 'up'}`)
  } else if (msg.t === 'wheel') {
    const dy = Math.max(-1200, Math.min(1200, Math.round(Number(msg.dy) || 0)))
    const dx = Math.max(-1200, Math.min(1200, Math.round(Number(msg.dx) || 0)))
    nativeSys.input(`wheel ${x} ${y} ${dy} ${dx}`)
  }
}

// ───────────── aviso na tela + Esc 3× do lado de quem transmite ─────────────

const ESC_WINDOW_MS = 1500
let noticeWin: BrowserWindow | null = null
let escTimes: number[] = []
let active = false
let onEscape: () => void = () => undefined

export function onControlEscape(cb: () => void): void {
  onEscape = cb
}

const noticeHtml = (text: string): string => `<!doctype html><html><head><meta charset="utf-8"><title>Kami Stream — controle remoto</title><style>
  html,body{margin:0;height:100%;background:transparent;overflow:hidden;user-select:none}
  body{display:flex;align-items:flex-start;justify-content:center;padding-top:6px;box-sizing:border-box;
       font:600 12px "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;color:#fff}
  div{padding:5px 14px;border-radius:999px;background:rgba(12,12,20,.38);border:1px solid rgba(255,255,255,.14);
      opacity:.78;white-space:nowrap;text-shadow:0 1px 2px rgba(0,0,0,.6)}
  b{color:#fde68a}
</style></head><body><div>${text}</div></body></html>`

const escapeHtml = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** Mostra (ou esconde, com null) o aviso discreto no topo da tela transmitida. */
function showNotice(target: ShareTarget | null, who: string | null): void {
  if (!who) {
    if (noticeWin && !noticeWin.isDestroyed()) noticeWin.close()
    noticeWin = null
    return
  }
  const display =
    screen.getAllDisplays().find((d) => String(d.id) === target?.displayId) ?? screen.getPrimaryDisplay()
  const width = 520
  const height = 40
  const area = display.workArea
  const bounds = { x: Math.round(area.x + (area.width - width) / 2), y: area.y, width, height }
  if (!noticeWin || noticeWin.isDestroyed()) {
    noticeWin = new BrowserWindow({
      ...bounds,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      show: false,
      title: 'Kami Stream — controle remoto',
      webPreferences: { sandbox: true, contextIsolation: true, javascript: false }
    })
    noticeWin.setIgnoreMouseEvents(true)
    noticeWin.setAlwaysOnTop(true, 'screen-saver')
    // Fica fora da transmissão: quem controla já tem o próprio aviso.
    noticeWin.setContentProtection(true)
    noticeWin.on('closed', () => (noticeWin = null))
  }
  noticeWin.setBounds(bounds)
  const text = `<b>${escapeHtml(who)}</b> está controlando este computador · aperte <b>Esc 3×</b> para parar`
  void noticeWin.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(noticeHtml(text)))
  noticeWin.showInactive()
}

/** A interface avisa quem está controlando (null = ninguém). Liga o aviso e o gancho do Esc. */
export function setControlActive(target: ShareTarget | null, who: string | null): void {
  const on = !!who
  showNotice(target, who)
  if (on !== active) {
    active = on
    escTimes = []
    void nativeSys.escHook(on).catch(() => undefined)
  }
}

/** Evento do gancho: Esc apertado (pelo teclado físico ou pelo controle remoto). */
export function handleEscPress(): void {
  if (!active) return
  const now = Date.now()
  escTimes = [...escTimes.filter((t) => now - t < ESC_WINDOW_MS), now]
  if (escTimes.length >= 3) {
    escTimes = []
    releaseControlInput()
    onEscape()
  }
}

/** Solta todas as teclas e botões que o controle remoto deixou pressionados. */
export function releaseControlInput(): void {
  nativeSys.input('release')
}
