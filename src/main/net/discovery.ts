import { createSocket, type Socket } from 'node:dgram'
import { networkInterfaces } from 'node:os'
import { EventEmitter } from 'node:events'
import type { NearbyInvite, NearbyPeer } from '../../shared/types'

/**
 * Descoberta na rede local (casa) e em VPNs de jogos (Radmin, ZeroTier…), via broadcast UDP —
 * a mesma técnica que jogos usam para achar partidas na LAN.
 * Cada app se anuncia a cada 3 s; quem não aparece por 10 s sai da lista.
 */

export const DISCOVERY_PORT = 7879
const ANNOUNCE_MS = 3000
const EXPIRE_MS = 10_000

export interface Announce {
  id: string
  name: string
  /** Hospeda um servidor (na porta `port`, alcançável pelo IP de origem do pacote). */
  host: boolean
  port: number
  invite?: string
  /** Servidor em que está conectado (modo cliente). */
  server?: { address: string; invite: string }
}

interface Packet extends Announce {
  t: 'kami' | 'kami-invite'
  v: 1
}

function broadcastTargets(): { local: string; broadcast: string }[] {
  const out: { local: string; broadcast: string }[] = []
  for (const list of Object.values(networkInterfaces())) {
    for (const ni of list ?? []) {
      if (ni.family !== 'IPv4' || ni.internal || ni.address.startsWith('169.254')) continue
      const ip = ni.address.split('.').map(Number)
      const mask = ni.netmask.split('.').map(Number)
      const bc = ip.map((o, i) => (o | (~mask[i] & 255)) & 255).join('.')
      out.push({ local: ni.address, broadcast: bc })
    }
  }
  return out
}

export class Discovery extends EventEmitter {
  private rx: Socket | null = null
  private timer: NodeJS.Timeout | null = null
  private peers = new Map<string, NearbyPeer>()
  private getAnnounce: () => Announce | null = () => null

  start(getAnnounce: () => Announce | null): void {
    this.stop()
    this.getAnnounce = getAnnounce
    const rx = createSocket({ type: 'udp4', reuseAddr: true })
    rx.on('message', (msg, rinfo) => this.onMessage(msg, rinfo.address))
    rx.on('error', (e) => console.warn('descoberta:', e.message))
    rx.bind(DISCOVERY_PORT, () => {
      try {
        rx.setBroadcast(true)
      } catch {
        /* ignora */
      }
    })
    this.rx = rx
    this.timer = setInterval(() => this.tick(), ANNOUNCE_MS)
    this.tick()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    try {
      this.rx?.close()
    } catch {
      /* já fechado */
    }
    this.rx = null
    if (this.peers.size) {
      this.peers.clear()
      this.emit('peers', [])
    }
  }

  list(): NearbyPeer[] {
    return [...this.peers.values()]
  }

  /** Envia um convite direto (unicast) para alguém da rede. */
  invite(toIp: string, a: Announce): void {
    this.send(Buffer.from(JSON.stringify({ ...a, t: 'kami-invite', v: 1 } satisfies Packet)), [toIp])
  }

  private tick(): void {
    const a = this.getAnnounce()
    if (a) {
      const payload = Buffer.from(JSON.stringify({ ...a, t: 'kami', v: 1 } satisfies Packet))
      const targets = broadcastTargets()
      // Broadcast dirigido de cada rede (ex.: 192.168.0.255, 26.255.255.255) + broadcast limitado.
      this.send(payload, [...new Set([...targets.map((t) => t.broadcast), '255.255.255.255'])])
    }
    // Expira quem sumiu.
    const now = Date.now()
    let changed = false
    for (const [id, p] of this.peers) {
      if (now - p.lastSeen > EXPIRE_MS) {
        this.peers.delete(id)
        changed = true
      }
    }
    if (changed) this.emit('peers', this.list())
  }

  private send(payload: Buffer, addresses: string[]): void {
    const sock = createSocket('udp4')
    sock.on('error', () => undefined)
    sock.bind(0, () => {
      try {
        sock.setBroadcast(true)
      } catch {
        /* ignora */
      }
      let pending = addresses.length
      for (const addr of addresses) {
        sock.send(payload, DISCOVERY_PORT, addr, () => {
          if (--pending === 0) sock.close()
        })
      }
    })
  }

  private onMessage(msg: Buffer, fromIp: string): void {
    let p: Packet
    try {
      p = JSON.parse(msg.toString('utf8')) as Packet
    } catch {
      return
    }
    if (p.v !== 1 || typeof p.id !== 'string' || typeof p.name !== 'string') return
    const self = this.getAnnounce()
    if (self && p.id === self.id) return
    const port = Number(p.port) || 7880

    if (p.t === 'kami-invite') {
      if (!p.invite) return
      const inv: NearbyInvite = { id: p.id, name: p.name.slice(0, 40), address: `${fromIp}:${port}`, invite: String(p.invite) }
      this.emit('invite', inv)
      return
    }
    if (p.t !== 'kami') return

    // "127.0.0.1:porta" no anúncio significa "o servidor está no PC dessa pessoa": troca pelo IP dela.
    if (p.server?.address && /^(127\.|localhost)/i.test(p.server.address)) {
      p.server = { ...p.server, address: p.server.address.replace(/^[^:]+/, fromIp) }
    }
    const known = this.peers.get(p.id)
    const peer: NearbyPeer = {
      id: p.id,
      name: p.name.slice(0, 40),
      ip: fromIp,
      host: !!p.host,
      address: p.host ? `${fromIp}:${port}` : undefined,
      invite: p.host && p.invite ? String(p.invite) : undefined,
      server: !p.host && p.server?.address ? { address: String(p.server.address), invite: String(p.server.invite ?? '') } : undefined,
      lastSeen: Date.now()
    }
    // Se a mesma pessoa aparece por duas redes (casa e Radmin), mantém o primeiro IP visto.
    if (known && known.ip !== fromIp && Date.now() - known.lastSeen < EXPIRE_MS) {
      known.lastSeen = Date.now()
      return
    }
    this.peers.set(p.id, peer)
    const changed =
      !known || known.name !== peer.name || known.host !== peer.host || known.address !== peer.address || known.server?.address !== peer.server?.address
    if (changed) this.emit('peers', this.list())
  }
}

export const discovery = new Discovery()
