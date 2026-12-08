import { app } from 'electron'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { autoUpdater } from 'electron-updater'

/**
 * Atualização automática pelas Releases do GitHub (lucaslange-ti/kami-stream).
 * Ao abrir, o app procura uma versão nova e baixa em segundo plano. Quando o usuário fecha
 * a janela (fora de uma sala) ou sai pelo ícone da bandeja, a atualização é instalada em
 * silêncio — na próxima vez que abrir, já é a versão nova.
 */

const CHECK_EVERY_MS = 4 * 60 * 60 * 1000

let readyVersion: string | null = null

function log(msg: string): void {
  try {
    appendFileSync(join(app.getPath('userData'), 'updater.log'), `[${new Date().toISOString()}] ${msg}\n`)
  } catch {
    /* sem log */
  }
}

export function startUpdater(onReady: (version: string) => void): void {
  if (!app.isPackaged) return
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.logger = { info: log, warn: log, error: log, debug: () => undefined }

  autoUpdater.on('update-available', (info) => log(`versão nova encontrada: ${info.version}`))
  autoUpdater.on('update-downloaded', (info) => {
    readyVersion = info.version
    log(`versão ${info.version} baixada; instala ao fechar`)
    onReady(info.version)
  })
  autoUpdater.on('error', (e) => log(`erro: ${e?.message ?? e}`))

  const check = (): void => {
    autoUpdater.checkForUpdates().catch((e: Error) => log(`falha ao verificar: ${e.message}`))
  }
  setTimeout(check, 5000)
  setInterval(check, CHECK_EVERY_MS)
}

export function updateReady(): string | null {
  return readyVersion
}

/** Fecha o app e instala a atualização baixada em silêncio (sem reabrir). */
export function installUpdateNow(): void {
  log(`instalando ${readyVersion}`)
  autoUpdater.quitAndInstall(true, false)
}
