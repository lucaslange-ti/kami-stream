import { mount, unmount } from 'svelte'
import PopoutWindow from '../components/PopoutWindow.svelte'

/**
 * Janela separada: uma janela normal (com moldura, maximizável, na barra de tarefas) que mostra
 * uma transmissão com todos os controles do app (volume, desenho, estatísticas, tela cheia).
 * Como a sobreposição, é aberta com window.open no mesmo processo da interface: o componente
 * Svelte é montado direto no documento da janela nova e o vídeo é decodificado uma vez só.
 */

interface OpenPopout {
  win: Window
  finish: () => void
}

const open = new Map<string, OpenPopout>()

function frameNameFor(key: string): string {
  return 'kami-window-' + key.replace(/[^\w-]/g, '_')
}

/** Copia as folhas de estilo do app (CSS global + estilos dos componentes) para a janela nova. */
function syncStyles(doc: Document): void {
  for (const el of doc.head.querySelectorAll('[data-kami-style]')) el.remove()
  for (const node of document.head.querySelectorAll('style, link[rel="stylesheet"]')) {
    const copy = node.cloneNode(true) as HTMLElement
    // about:blank não resolve caminhos relativos do jeito esperado: usa o endereço absoluto.
    if (node instanceof HTMLLinkElement) (copy as HTMLLinkElement).href = node.href
    copy.setAttribute('data-kami-style', '')
    doc.head.appendChild(copy)
  }
}

export function isPopoutOpen(key: string): boolean {
  const o = open.get(key)
  return !!o && !o.win.closed
}

export function openPopout(key: string, onClosed: () => void): boolean {
  const existing = open.get(key)
  if (existing && !existing.win.closed) {
    existing.win.focus()
    return true
  }

  const win = window.open('about:blank', frameNameFor(key))
  if (!win) return false
  const doc = win.document
  doc.documentElement.lang = 'pt-BR'
  doc.title = 'Kami Stream'
  syncStyles(doc)

  // Em desenvolvimento o Vite injeta/atualiza estilos sob demanda: acompanha as mudanças.
  let syncQueued = false
  const styleWatcher = new MutationObserver(() => {
    if (syncQueued) return
    syncQueued = true
    queueMicrotask(() => {
      syncQueued = false
      if (!win.closed) syncStyles(doc)
    })
  })
  styleWatcher.observe(document.head, { childList: true, subtree: true, characterData: true })

  const target = doc.createElement('div')
  target.id = 'app'
  doc.body.appendChild(target)

  let done = false
  const finish = (): void => {
    if (done) return
    done = true
    clearInterval(timer)
    styleWatcher.disconnect()
    try {
      void unmount(app)
    } catch {
      /* janela já destruída */
    }
    open.delete(key)
    if (!win.closed) win.close()
    onClosed()
  }

  const app = mount(PopoutWindow, { target, props: { key, doc, onclose: finish } })
  win.addEventListener('pagehide', finish)
  const timer = setInterval(() => {
    if (win.closed) finish()
  }, 400)
  open.set(key, { win, finish })
  win.focus()
  return true
}

export function focusPopout(key: string): void {
  const o = open.get(key)
  if (o && !o.win.closed) o.win.focus()
}

export function closePopout(key: string): void {
  open.get(key)?.finish()
}

/** Fecha janelas separadas cujas transmissões acabaram. */
export function prunePopouts(activeKeys: Set<string>): void {
  for (const [key, o] of open) if (!activeKeys.has(key)) o.finish()
}
