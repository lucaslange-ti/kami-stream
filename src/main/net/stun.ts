import { createSocket } from 'node:dgram'
import { randomBytes } from 'node:crypto'

const STUN_SERVERS: [string, number][] = [
  ['stun.l.google.com', 19302],
  ['stun1.l.google.com', 19302],
  ['stun.cloudflare.com', 3478]
]

/** Descobre o IP público deste PC com uma consulta STUN (só uma pergunta, não é hospedagem). */
export async function stunPublicIp(timeoutMs = 2500): Promise<string | null> {
  for (const [host, port] of STUN_SERVERS) {
    const ip = await query(host, port, timeoutMs).catch(() => null)
    if (ip) return ip
  }
  return null
}

function query(host: string, port: number, timeoutMs: number): Promise<string | null> {
  return new Promise((resolve) => {
    const sock = createSocket('udp4')
    const tid = randomBytes(12)
    const req = Buffer.alloc(20)
    req.writeUInt16BE(0x0001, 0) // Binding Request
    req.writeUInt16BE(0, 2)
    req.writeUInt32BE(0x2112a442, 4)
    tid.copy(req, 8)

    const done = (ip: string | null): void => {
      clearTimeout(timer)
      try {
        sock.close()
      } catch {
        /* já fechado */
      }
      resolve(ip)
    }
    const timer = setTimeout(() => done(null), timeoutMs)

    sock.on('error', () => done(null))
    sock.on('message', (msg) => {
      if (msg.length < 20 || msg.readUInt16BE(0) !== 0x0101 || !msg.subarray(8, 20).equals(tid)) return
      let off = 20
      while (off + 4 <= msg.length) {
        const type = msg.readUInt16BE(off)
        const len = msg.readUInt16BE(off + 2)
        const val = msg.subarray(off + 4, off + 4 + len)
        if ((type === 0x0020 || type === 0x0001) && val[1] === 0x01) {
          const raw = val.readUInt32BE(4) ^ (type === 0x0020 ? 0x2112a442 : 0)
          done([raw >>> 24, (raw >>> 16) & 255, (raw >>> 8) & 255, raw & 255].join('.'))
          return
        }
        off += 4 + len + ((4 - (len % 4)) % 4)
      }
      done(null)
    })
    sock.send(req, port, host, (err) => {
      if (err) done(null)
    })
  })
}

export function isPrivateIp(ip: string): boolean {
  const p = ip.split('.').map(Number)
  if (p.length !== 4 || p.some((n) => Number.isNaN(n))) return false
  return (
    p[0] === 10 ||
    p[0] === 127 ||
    (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
    (p[0] === 192 && p[1] === 168) ||
    (p[0] === 100 && p[1] >= 64 && p[1] <= 127) || // CGNAT
    (p[0] === 169 && p[1] === 254)
  )
}
