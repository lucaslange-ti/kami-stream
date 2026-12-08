import { app } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** Caminho de um binário empacotado em resources/bin (dev) ou {resources}/bin (instalado). */
export function binPath(file: string): string {
  const packaged = join(process.resourcesPath, 'bin', file)
  if (app.isPackaged && existsSync(packaged)) return packaged
  return join(app.getAppPath(), 'resources', 'bin', file)
}

const NATIVE_EXE = (): string => binPath('kami-native.exe')

// ───────────── Serviço de consultas (processo persistente) ─────────────

type Pending = { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }

class SysClient {
  private proc: ChildProcessWithoutNullStreams | null = null
  private nextId = 1
  private pending = new Map<string, Pending>()
  private buffer = ''
  /** Eventos espontâneos do auxiliar (ex.: cliques do gancho de mouse). */
  onEvent: (msg: Record<string, unknown>) => void = () => undefined

  private ensure(): ChildProcessWithoutNullStreams {
    if (this.proc && this.proc.exitCode === null) return this.proc
    const proc = spawn(NATIVE_EXE(), ['sys'], { windowsHide: true })
    proc.stdout.setEncoding('utf8')
    proc.stdout.on('data', (chunk: string) => {
      this.buffer += chunk
      let nl: number
      while ((nl = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, nl).trim()
        this.buffer = this.buffer.slice(nl + 1)
        if (!line) continue
        try {
          const msg = JSON.parse(line) as Record<string, unknown>
          if (msg.event) {
            this.onEvent(msg)
            continue
          }
          const p = this.pending.get(String(msg.id))
          if (!p) continue
          this.pending.delete(String(msg.id))
          clearTimeout(p.timer)
          if (msg.error) p.reject(new Error(String(msg.error)))
          else p.resolve(msg)
        } catch {
          /* linha inválida */
        }
      }
    })
    proc.stderr.on('data', (d) => console.warn(String(d).trim()))
    proc.on('exit', () => {
      for (const p of this.pending.values()) {
        clearTimeout(p.timer)
        p.reject(new Error('kami-native encerrou'))
      }
      this.pending.clear()
      this.proc = null
    })
    proc.on('error', (e) => console.error('kami-native sys:', e.message))
    this.proc = proc
    return proc
  }

  request<T = Record<string, unknown>>(cmd: string, arg = ''): Promise<T> {
    return new Promise((resolve, reject) => {
      let proc: ChildProcessWithoutNullStreams
      try {
        proc = this.ensure()
      } catch (e) {
        reject(e as Error)
        return
      }
      const id = String(this.nextId++)
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`kami-native: tempo esgotado em ${cmd}`))
      }, 5000)
      this.pending.set(id, { resolve: resolve as (v: Record<string, unknown>) => void, reject, timer })
      proc.stdin.write(`${id} ${cmd} ${arg}\n`)
    })
  }

  /** Envia um comando sem esperar resposta (usado pelo controle remoto, muitas vezes por segundo). */
  fire(cmd: string, arg = ''): void {
    try {
      this.ensure().stdin.write(`0 ${cmd} ${arg}
`)
    } catch {
      /* auxiliar indisponível */
    }
  }

  dispose(): void {
    this.proc?.stdin.end()
    this.proc?.kill()
    this.proc = null
  }
}

export const sys = new SysClient()

export interface WindowRect {
  exists: boolean
  x: number
  y: number
  w: number
  h: number
  minimized: boolean
  visible: boolean
}

export const nativeSys = {
  foreground: () => sys.request<{ pid: number; exe: string; hwnd: string }>('foreground'),
  windowRect: (hwnd: string) => sys.request<WindowRect>('windowRect', hwnd),
  windowProcesses: (hwnds: string[]) =>
    sys.request<{ items: { hwnd: string; pid: number; exe: string }[] }>('windowProcesses', hwnds.join(',')),
  audioApps: () => sys.request<{ items: { pid: number; exe: string; name: string }[] }>('audioApps', String(process.pid)),
  processes: () => sys.request<{ items: { pid: number; exe: string }[] }>('processes'),
  mouseHook: (on: boolean) => sys.request<{ on: boolean }>('mouseHook', on ? 'on' : 'off'),
  escHook: (on: boolean) => sys.request<{ on: boolean }>('escHook', on ? 'on' : 'off'),
  /** Controle remoto: ver RemoteInput.cs para o formato. */
  input: (arg: string) => sys.fire('input', arg)
}

// ───────────── Captura de áudio ─────────────

export interface AudioCaptureOptions {
  ignoreApps: string[]
  onlyPid?: number
}

/**
 * Processo de captura de áudio. Entrega PCM float32 estéreo 48 kHz em blocos alinhados por frame.
 */
export class AudioCapture {
  private proc: ChildProcessWithoutNullStreams | null = null
  private rest: Buffer = Buffer.alloc(0)

  constructor(
    private onPcm: (pcm: Float32Array) => void,
    private onLog: (msg: string) => void
  ) {}

  start(opt: AudioCaptureOptions): void {
    this.stop()
    const args = ['audio', '--ignore-pid', String(process.pid)]
    if (opt.ignoreApps.length) args.push('--ignore', opt.ignoreApps.join(';'))
    if (opt.onlyPid) args.push('--only-pid', String(opt.onlyPid))

    const proc = spawn(NATIVE_EXE(), args, { windowsHide: true })
    this.proc = proc
    this.rest = Buffer.alloc(0)
    proc.stdout.on('data', (chunk: Buffer) => {
      const buf = this.rest.length ? Buffer.concat([this.rest, chunk]) : chunk
      const usable = buf.length - (buf.length % 8) // 1 frame = 2 canais × 4 bytes
      if (usable > 0) {
        // Copia para um ArrayBuffer próprio (alinhado) antes de enviar por IPC.
        const out = new Float32Array(usable / 4)
        Buffer.from(out.buffer).set(buf.subarray(0, usable))
        this.onPcm(out)
      }
      this.rest = Buffer.from(buf.subarray(usable))
    })
    proc.stderr.on('data', (d) => this.onLog(String(d).trim()))
    proc.on('exit', (code) => {
      if (this.proc === proc) {
        this.proc = null
        if (code) this.onLog(`[kami-native] captura de áudio encerrou (código ${code})`)
      }
    })
    proc.on('error', (e) => this.onLog('[kami-native] ' + e.message))
  }

  get running(): boolean {
    return this.proc !== null
  }

  stop(): void {
    if (!this.proc) return
    const proc = this.proc
    this.proc = null
    proc.stdin.end()
    setTimeout(() => {
      if (proc.exitCode === null) proc.kill()
    }, 1000)
  }
}
