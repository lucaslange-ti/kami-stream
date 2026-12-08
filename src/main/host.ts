import { app } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, renameSync, statSync, writeFileSync, type WriteStream } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { AccessToken } from 'livekit-server-sdk'
import { binPath } from './native'
import { settings } from './settings'
import { UpnpMapper } from './net/upnp'
import { isPrivateIp, stunPublicIp } from './net/stun'
import { buildJoinLink, LOBBY_ROOM, ROOM_CODE_RE, roomName, type ServerStatus } from '../shared/types'

/** Porta interna do LiveKit (não é exposta: o gateway faz o proxy). */
const LIVEKIT_INTERNAL_PORT = 7890

export function lanAddress(): string {
  for (const list of Object.values(networkInterfaces())) {
    for (const ni of list ?? []) {
      if (ni.family === 'IPv4' && !ni.internal && !ni.address.startsWith('169.254')) return ni.address
    }
  }
  return '127.0.0.1'
}

export async function mintToken(identity: string, name: string, room: string): Promise<string> {
  const s = settings.get().server
  const at = new AccessToken(s.apiKey, s.apiSecret, { identity, name, ttl: '24h' })
  at.addGrant({
    room,
    roomJoin: true,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
    canUpdateOwnMetadata: true
  })
  return at.toJwt()
}

function readJson(req: http.IncomingMessage, limit = 8192): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let body = ''
    req.setEncoding('utf8')
    req.on('data', (c: string) => {
      body += c
      if (body.length > limit) {
        reject(new Error('corpo grande demais'))
        req.destroy()
      }
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(body || '{}') as Record<string, unknown>)
      } catch (e) {
        reject(e as Error)
      }
    })
    req.on('error', reject)
  })
}

function isLocal(req: http.IncomingMessage): boolean {
  const a = req.socket.remoteAddress ?? ''
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1'
}

/**
 * Servidor do Kami Stream rodando no seu PC:
 *  • LiveKit (SFU) em 127.0.0.1:7890 + portas de mídia (TCP 7881 / UDP 7882);
 *  • gateway HTTP na porta pública (7880): emite tokens para quem tem o convite
 *    e repassa o resto (WebSocket de sinalização) para o LiveKit;
 *  • UPnP para abrir as portas no roteador automaticamente.
 */
class HostServer extends EventEmitter {
  private lk: ChildProcess | null = null
  private gateway: http.Server | null = null
  private upnp = new UpnpMapper()
  private log: WriteStream | null = null
  private stopping = false
  private restartTimer: NodeJS.Timeout | null = null
  status: ServerStatus = {
    mode: 'client',
    state: 'off',
    message: '',
    publicAddress: '',
    localAddress: '',
    upnp: 'off',
    cgnat: false,
    inviteLink: ''
  }

  private setStatus(patch: Partial<ServerStatus>): void {
    this.status = { ...this.status, ...patch }
    this.emit('status', this.status)
  }

  get running(): boolean {
    return this.status.state === 'running'
  }

  // ───────────── fila de operações + log ─────────────

  private queue: Promise<void> = Promise.resolve()
  private sockets = new Set<net.Socket>()
  private healthTimer: NodeJS.Timeout | null = null
  private healthFails = 0
  private hostLog: WriteStream | null = null

  /** Iniciar/parar nunca rodam ao mesmo tempo (evita estados pela metade). */
  private enqueue(fn: () => Promise<void>): Promise<void> {
    const run = this.queue.then(fn, fn)
    this.queue = run.catch((e) => this.note(`erro: ${(e as Error).message}`))
    return run
  }

  /** Log do processo principal em server/host.log, para diagnosticar quedas. */
  private note(msg: string): void {
    try {
      if (!this.hostLog) {
        const dir = join(app.getPath('userData'), 'server')
        if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
        const file = join(dir, 'host.log')
        const big = existsSync(file) && statSync(file).size > 1_000_000
        this.hostLog = createWriteStream(file, { flags: big ? 'w' : 'a' })
      }
      this.hostLog.write(`${new Date().toISOString()} ${msg}\n`)
    } catch {
      /* sem log */
    }
  }

  start(): Promise<void> {
    return this.enqueue(() => this.doStart())
  }

  stop(): Promise<void> {
    return this.enqueue(() => this.doStop())
  }

  private async doStart(): Promise<void> {
    this.note('iniciando servidor')
    if (this.lk || this.gateway) await this.doStop()
    this.stopping = false
    const s = settings.get().server
    const exe = binPath('livekit-server.exe')
    if (!existsSync(exe)) {
      this.setStatus({ mode: 'host', state: 'error', message: 'livekit-server.exe não encontrado. Rode "npm run setup".' })
      return
    }
    this.setStatus({
      mode: 'host',
      state: 'starting',
      message: 'Iniciando servidor…',
      localAddress: `${lanAddress()}:${s.port}`,
      upnp: s.upnp ? 'trying' : 'off',
      cgnat: false
    })

    // 1) Descobre o IP público (UPnP + STUN) para anunciar aos amigos.
    const [upnpResult, stunIp] = await Promise.all([
      s.upnp
        ? this.upnp
            .map([
              { port: s.port, protocol: 'TCP', description: 'Kami Stream (sinalização)' },
              { port: s.rtcTcpPort, protocol: 'TCP', description: 'Kami Stream (mídia TCP)' },
              { port: s.rtcUdpPort, protocol: 'UDP', description: 'Kami Stream (mídia UDP)' }
            ])
            .catch(() => ({ ok: false, externalIp: null, localAddress: null }))
        : Promise.resolve(null),
      stunPublicIp()
    ])
    if (this.stopping) return

    const routerIp = upnpResult?.externalIp ?? null
    const publicIp = stunIp ?? routerIp
    // Se o IP que o roteador vê já é privado (ou difere do IP real), há CGNAT / NAT duplo.
    const cgnat = !!routerIp && (isPrivateIp(routerIp) || (!!stunIp && stunIp !== routerIp))
    const manual = s.publicAddress.trim()
    const publicAddress = manual ? (manual.includes(':') ? manual : `${manual}:${s.port}`) : publicIp ? `${publicIp}:${s.port}` : ''
    this.setStatus({
      upnp: upnpResult ? (upnpResult.ok ? 'ok' : 'failed') : 'off',
      cgnat,
      publicAddress,
      inviteLink: publicAddress ? buildJoinLink({ address: publicAddress, invite: s.hostInvite }) : ''
    })

    // 2) LiveKit
    const nodeIp = manual && /^\d+\.\d+\.\d+\.\d+/.test(manual) ? manual.split(':')[0] : publicIp
    const dir = join(app.getPath('userData'), 'server')
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    const cfgPath = join(dir, 'livekit.yaml')
    writeFileSync(cfgPath, this.livekitConfig(nodeIp), 'utf8')
    // Guarda o log da execução anterior (útil para entender travamentos que já passaram).
    const logPath = join(dir, 'livekit.log')
    try {
      if (existsSync(logPath)) renameSync(logPath, join(dir, 'livekit.prev.log'))
    } catch {
      /* arquivo em uso */
    }
    this.log = createWriteStream(logPath, { flags: 'a' })

    // Se o app fechou de forma inesperada antes, um LiveKit antigo pode ainda estar segurando as portas.
    if (await this.livekitAlive()) {
      this.note('LiveKit antigo ainda respondendo; encerrando')
      await runQuiet('taskkill', ['/F', '/IM', 'livekit-server.exe'], 4000)
      await sleep(400)
    }

    const lk = spawn(exe, ['--config', cfgPath], { windowsHide: true })
    this.lk = lk
    this.note(`LiveKit iniciado (pid ${lk.pid})`)
    lk.stdout?.pipe(this.log, { end: false })
    lk.stderr?.pipe(this.log, { end: false })
    lk.on('exit', (code, signal) => {
      this.note(`LiveKit encerrou (código ${code}, sinal ${signal})${this.stopping ? ' — esperado' : ''}`)
      if (this.lk !== lk) return
      this.lk = null
      if (this.stopping) return
      this.setStatus({ state: 'error', message: `O servidor parou (código ${code}). Reiniciando…` })
      this.scheduleRestart(2000)
    })
    lk.on('error', (e) => {
      this.note(`erro ao executar o LiveKit: ${e.message}`)
      this.setStatus({ state: 'error', message: e.message })
    })

    // 3) Gateway público
    try {
      await this.startGateway(s.port)
    } catch (e) {
      this.note(`porta ${s.port} indisponível: ${(e as Error).message}`)
      this.setStatus({ state: 'error', message: `Não foi possível usar a porta ${s.port}: ${(e as Error).message}` })
      this.scheduleRestart(5000)
      return
    }

    // 4) Espera o LiveKit responder
    for (let i = 0; i < 40 && !this.stopping; i++) {
      if (await this.livekitAlive()) {
        this.note('servidor ativo')
        this.setStatus({
          state: 'running',
          message: cgnat
            ? 'Servidor ativo, mas sua internet usa CGNAT: amigos de fora podem não conseguir entrar.'
            : 'Servidor ativo'
        })
        this.startHealthCheck()
        return
      }
      await sleep(250)
    }
    if (!this.stopping) {
      this.note('LiveKit não respondeu a tempo')
      this.setStatus({ state: 'error', message: 'O servidor não respondeu. Tentando de novo…' })
      this.scheduleRestart(3000)
    }
  }

  private scheduleRestart(ms: number): void {
    if (this.restartTimer) clearTimeout(this.restartTimer)
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null
      if (settings.get().server.mode === 'host') void this.start()
    }, ms)
  }

  /** Vigia: se o LiveKit ou o gateway pararem de responder, reinicia sozinho. */
  private startHealthCheck(): void {
    if (this.healthTimer) clearInterval(this.healthTimer)
    this.healthFails = 0
    this.healthTimer = setInterval(async () => {
      if (this.status.state !== 'running' || this.stopping) return
      const ok = (await this.livekitAlive()) && !!this.gateway?.listening
      this.healthFails = ok ? 0 : this.healthFails + 1
      if (this.healthFails >= 2) {
        this.note('vigia: servidor não responde; reiniciando')
        this.healthFails = 0
        this.setStatus({ state: 'error', message: 'O servidor parou de responder. Reiniciando…' })
        void this.start()
      }
    }, 5000)
  }

  private livekitConfig(nodeIp: string | null): string {
    const s = settings.get().server
    const lines = [
      `port: ${LIVEKIT_INTERNAL_PORT}`,
      'rtc:',
      `  tcp_port: ${s.rtcTcpPort}`,
      `  udp_port: ${s.rtcUdpPort}`,
      ...(nodeIp ? ['  use_external_ip: false', `  node_ip: ${nodeIp}`] : ['  use_external_ip: true', '  skip_external_ip_validation: true']),
      '  advertise_internal_ip: true',
      '  enable_loopback_candidate: true',
      '  congestion_control:',
      '    enabled: true',
      '    allow_pause: false',
      '  packet_buffer_size_video: 1000',
      'room:',
      '  auto_create: true',
      '  empty_timeout: 120',
      '  departure_timeout: 20',
      '  enabled_codecs:',
      '    - mime: audio/opus',
      '    - mime: audio/red',
      '    - mime: video/h264',
      '    - mime: video/vp8',
      '    - mime: video/vp9',
      '    - mime: video/av1',
      '    - mime: video/h265',
      'keys:',
      `  ${s.apiKey}: ${s.apiSecret}`,
      'logging:',
      '  level: info'
    ]
    return lines.join('\n') + '\n'
  }

  private livekitAlive(): Promise<boolean> {
    return new Promise((resolve) => {
      const req = http.get({ host: '127.0.0.1', port: LIVEKIT_INTERNAL_PORT, path: '/', timeout: 500 }, (res) => {
        res.resume()
        resolve(true)
      })
      req.on('timeout', () => req.destroy())
      req.on('error', () => resolve(false))
    })
  }

  private startGateway(port: number): Promise<void> {
    const server = http.createServer((req, res) => void this.handle(req, res))
    const track = (s: net.Socket): void => {
      this.sockets.add(s)
      s.on('close', () => this.sockets.delete(s))
    }
    // Todas as conexões (inclusive WebSockets já "promovidos") são rastreadas para poder encerrá-las ao parar.
    server.on('connection', track)
    server.on('upgrade', (req, socket, head) => {
      const client = socket as net.Socket
      const upstream = net.connect(LIVEKIT_INTERNAL_PORT, '127.0.0.1', () => {
        let raw = `${req.method} ${req.url} HTTP/1.1\r\n`
        for (let i = 0; i < req.rawHeaders.length; i += 2) raw += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`
        upstream.write(raw + '\r\n')
        if (head?.length) upstream.write(head)
        upstream.pipe(client)
        client.pipe(upstream)
      })
      track(upstream)
      upstream.setNoDelay(true)
      client.setNoDelay?.(true)
      upstream.on('error', () => client.destroy())
      upstream.on('close', () => client.destroy())
      client.on('error', () => upstream.destroy())
      client.on('close', () => upstream.destroy())
    })
    this.gateway = server
    return new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, '0.0.0.0', () => {
        server.off('error', reject)
        resolve()
      })
    })
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = req.url ?? '/'
    const send = (code: number, data: unknown): void => {
      res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
      res.end(JSON.stringify(data))
    }

    if (url === '/kami/ping') {
      send(200, { ok: true, app: 'kami-stream', version: app.getVersion() })
      return
    }

    if (url === '/kami/token' && req.method === 'POST') {
      try {
        const body = await readJson(req)
        const s = settings.get().server
        if (!isLocal(req) && body.invite !== s.hostInvite) {
          send(403, { error: 'Convite inválido. Peça um link novo para quem hospeda.' })
          return
        }
        const identity = String(body.identity ?? '').slice(0, 64)
        const name = String(body.name ?? '').slice(0, 40)
        const room = String(body.room ?? '')
        if (!/^[\w-]{8,64}$/.test(identity)) {
          send(400, { error: 'Identidade inválida' })
          return
        }
        let target: string
        if (room === LOBBY_ROOM) target = LOBBY_ROOM
        else if (ROOM_CODE_RE.test(room)) target = roomName(room)
        else {
          send(400, { error: 'Código de sala inválido' })
          return
        }
        send(200, { token: await mintToken(identity, name, target) })
      } catch (e) {
        send(400, { error: (e as Error).message })
      }
      return
    }

    // Todo o resto (ex.: /rtc/validate) vai para o LiveKit.
    const upstream = http.request(
      { host: '127.0.0.1', port: LIVEKIT_INTERNAL_PORT, method: req.method, path: url, headers: req.headers },
      (ures) => {
        res.writeHead(ures.statusCode ?? 502, ures.headers)
        ures.pipe(res)
      }
    )
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(502)
      res.end()
    })
    req.pipe(upstream)
  }

  private async doStop(): Promise<void> {
    this.note('parando servidor')
    this.stopping = true
    if (this.restartTimer) clearTimeout(this.restartTimer)
    this.restartTimer = null
    if (this.healthTimer) clearInterval(this.healthTimer)
    this.healthTimer = null

    // 1) LiveKit: pede para sair e espera de verdade (com prazo); se não sair, força.
    const lk = this.lk
    this.lk = null
    if (lk && lk.exitCode === null && lk.signalCode === null) {
      const exited = new Promise<void>((r) => lk.once('exit', () => r()))
      lk.kill()
      if (!(await withTimeout(exited, 3000))) {
        this.note(`LiveKit não saiu; forçando (pid ${lk.pid})`)
        await runQuiet('taskkill', ['/F', '/PID', String(lk.pid)], 3000)
      }
    }

    // 2) Gateway: para de aceitar e derruba todas as conexões abertas (nunca fica esperando).
    const gw = this.gateway
    this.gateway = null
    if (gw) {
      const closed = new Promise<void>((r) => gw.close(() => r()))
      for (const s of this.sockets) s.destroy()
      this.sockets.clear()
      gw.closeAllConnections?.()
      await withTimeout(closed, 1500)
    }

    await withTimeout(this.upnp.unmap().catch(() => undefined), 3000)
    this.log?.end()
    this.log = null
    this.setStatus({ state: 'off', message: '', upnp: 'off', publicAddress: '', inviteLink: '' })
    this.note('servidor parado')
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** true se a promessa terminou antes do prazo. */
async function withTimeout(p: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<false>((r) => (timer = setTimeout(() => r(false), ms)))
  const done = p.then(() => true as const)
  const result = await Promise.race([done, timeout])
  clearTimeout(timer)
  return result
}

/** Roda um comando auxiliar sem nunca travar (erro ou demora contam como "terminou"). */
function runQuiet(cmd: string, args: string[], ms: number): Promise<boolean> {
  return withTimeout(
    new Promise<void>((resolve) => {
      const p = spawn(cmd, args, { windowsHide: true })
      p.on('exit', () => resolve())
      p.on('error', () => resolve())
    }),
    ms
  )
}

export const host = new HostServer()
