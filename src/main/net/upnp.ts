import { createSocket } from 'node:dgram'
import http from 'node:http'

/**
 * Cliente UPnP IGD mínimo: encontra o roteador, abre portas e consulta o IP externo.
 * Evita que você precise configurar redirecionamento de portas manualmente.
 */

interface Gateway {
  controlUrl: string
  serviceType: string
  localAddress: string
}

export interface PortMapping {
  port: number
  protocol: 'TCP' | 'UDP'
  description: string
}

const SEARCH_TARGETS = [
  'urn:schemas-upnp-org:device:InternetGatewayDevice:1',
  'urn:schemas-upnp-org:device:InternetGatewayDevice:2',
  'urn:schemas-upnp-org:service:WANIPConnection:1',
  'urn:schemas-upnp-org:service:WANIPConnection:2',
  'urn:schemas-upnp-org:service:WANPPPConnection:1'
]

function discoverLocations(timeoutMs = 2500): Promise<string[]> {
  return new Promise((resolve) => {
    const sock = createSocket({ type: 'udp4', reuseAddr: true })
    const found = new Set<string>()
    sock.on('message', (msg) => {
      const m = /^location:\s*(.+)$/im.exec(msg.toString())
      if (m) found.add(m[1].trim())
    })
    sock.on('error', () => undefined)
    sock.bind(0, () => {
      for (const st of SEARCH_TARGETS) {
        const req =
          'M-SEARCH * HTTP/1.1\r\n' +
          'HOST: 239.255.255.250:1900\r\n' +
          'MAN: "ssdp:discover"\r\n' +
          'MX: 2\r\n' +
          `ST: ${st}\r\n\r\n`
        sock.send(req, 1900, '239.255.255.250')
      }
    })
    setTimeout(() => {
      try {
        sock.close()
      } catch {
        /* já fechado */
      }
      resolve([...found])
    }, timeoutMs)
  })
}

function httpRequest(
  url: string,
  opts: { method?: string; headers?: Record<string, string>; body?: string } = {}
): Promise<{ status: number; body: string; localAddress: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method: opts.method ?? 'GET', headers: opts.headers, timeout: 4000 }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (c) => (body += c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body, localAddress: res.socket?.localAddress ?? '' }))
    })
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', reject)
    if (opts.body) req.write(opts.body)
    req.end()
  })
}

async function findGateway(): Promise<Gateway | null> {
  for (const location of await discoverLocations()) {
    try {
      const res = await httpRequest(location)
      const services = res.body.split(/<service>/i).slice(1)
      for (const svc of services) {
        const type = /<serviceType>\s*([^<]+?)\s*<\/serviceType>/i.exec(svc)?.[1]
        const control = /<controlURL>\s*([^<]+?)\s*<\/controlURL>/i.exec(svc)?.[1]
        if (!type || !control || !/WAN(IP|PPP)Connection/i.test(type)) continue
        return {
          controlUrl: new URL(control, location).toString(),
          serviceType: type,
          localAddress: res.localAddress.replace(/^::ffff:/, '')
        }
      }
    } catch {
      /* tenta o próximo */
    }
  }
  return null
}

async function soap(gw: Gateway, action: string, args: Record<string, string | number>): Promise<string> {
  const argXml = Object.entries(args)
    .map(([k, v]) => `<${k}>${v}</${k}>`)
    .join('')
  const body =
    '<?xml version="1.0"?>' +
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
    `<s:Body><u:${action} xmlns:u="${gw.serviceType}">${argXml}</u:${action}></s:Body></s:Envelope>`
  const res = await httpRequest(gw.controlUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/xml; charset="utf-8"',
      SOAPAction: `"${gw.serviceType}#${action}"`,
      'Content-Length': String(Buffer.byteLength(body))
    },
    body
  })
  if (res.status !== 200) throw new Error(`UPnP ${action} falhou (HTTP ${res.status})`)
  return res.body
}

export class UpnpMapper {
  private gw: Gateway | null = null
  private mappings: PortMapping[] = []
  private renewTimer: NodeJS.Timeout | null = null
  externalIp: string | null = null

  async map(mappings: PortMapping[]): Promise<{ ok: boolean; externalIp: string | null; localAddress: string | null }> {
    this.gw = await findGateway()
    if (!this.gw) return { ok: false, externalIp: null, localAddress: null }
    this.mappings = mappings
    const ok = await this.apply()
    try {
      const xml = await soap(this.gw, 'GetExternalIPAddress', {})
      this.externalIp = /<NewExternalIPAddress>\s*([^<]*)\s*</i.exec(xml)?.[1] || null
    } catch {
      this.externalIp = null
    }
    // Renova a cada 50 min (lease de 1 h, alguns roteadores não aceitam lease infinito).
    this.renewTimer = setInterval(() => void this.apply(), 50 * 60 * 1000)
    return { ok, externalIp: this.externalIp, localAddress: this.gw.localAddress }
  }

  private async apply(): Promise<boolean> {
    if (!this.gw) return false
    let ok = true
    for (const m of this.mappings) {
      try {
        await soap(this.gw, 'AddPortMapping', {
          NewRemoteHost: '',
          NewExternalPort: m.port,
          NewProtocol: m.protocol,
          NewInternalPort: m.port,
          NewInternalClient: this.gw.localAddress,
          NewEnabled: 1,
          NewPortMappingDescription: m.description,
          NewLeaseDuration: 3600
        })
      } catch {
        ok = false
      }
    }
    return ok
  }

  async unmap(): Promise<void> {
    if (this.renewTimer) clearInterval(this.renewTimer)
    this.renewTimer = null
    const gw = this.gw
    if (!gw) return
    await Promise.all(
      this.mappings.map((m) =>
        soap(gw, 'DeletePortMapping', { NewRemoteHost: '', NewExternalPort: m.port, NewProtocol: m.protocol }).catch(
          () => undefined
        )
      )
    )
    this.mappings = []
  }
}
