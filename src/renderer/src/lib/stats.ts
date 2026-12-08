export interface StreamStats {
  width: number
  height: number
  fps: number
  bitrateKbps: number
  codec: string
  engine: string
  lossPct: number | null
  rttMs: number | null
  jitterMs: number | null
  limitation: string | null
}

interface StatsSource {
  getRTCStatsReport(): Promise<RTCStatsReport | undefined>
}

const LIMITATION: Record<string, string> = {
  bandwidth: 'banda',
  cpu: 'CPU',
  other: 'outro'
}

/** Lê estatísticas WebRTC a cada chamada, calculando bitrate pelo delta de bytes. */
export class StatsSampler {
  private lastBytes = 0
  private lastTime = 0

  constructor(
    private source: StatsSource,
    private local: boolean
  ) {}

  async sample(): Promise<StreamStats | null> {
    const report = await this.source.getRTCStatsReport().catch(() => undefined)
    if (!report) return null
    const all = [...report.values()] as Record<string, unknown>[]
    const rtp = all.find((s) => s.type === (this.local ? 'outbound-rtp' : 'inbound-rtp') && s.kind === 'video')
    if (!rtp) return null

    const bytes = Number(this.local ? rtp.bytesSent : rtp.bytesReceived) || 0
    const now = Number(rtp.timestamp) || performance.now()
    const bitrateKbps = this.lastTime ? ((bytes - this.lastBytes) * 8) / (now - this.lastTime) : 0
    this.lastBytes = bytes
    this.lastTime = now

    const codecStat = all.find((s) => s.id === rtp.codecId)
    const codec = String(codecStat?.mimeType ?? '').replace(/^video\//i, '').toUpperCase()
    const engine = String((this.local ? rtp.encoderImplementation : rtp.decoderImplementation) ?? '')

    let lossPct: number | null = null
    let jitterMs: number | null = null
    let rttMs: number | null = null
    if (this.local) {
      const remote = all.find((s) => s.type === 'remote-inbound-rtp' && s.kind === 'video')
      if (remote) {
        if (typeof remote.fractionLost === 'number') lossPct = remote.fractionLost * 100
        if (typeof remote.roundTripTime === 'number') rttMs = remote.roundTripTime * 1000
        if (typeof remote.jitter === 'number') jitterMs = remote.jitter * 1000
      }
    } else {
      const lost = Number(rtp.packetsLost) || 0
      const recv = Number(rtp.packetsReceived) || 0
      lossPct = recv + lost > 0 ? (lost / (recv + lost)) * 100 : 0
      if (typeof rtp.jitter === 'number') jitterMs = rtp.jitter * 1000
    }
    if (rttMs === null) {
      const pair = all.find((s) => s.type === 'candidate-pair' && (s.nominated || s.state === 'succeeded'))
      if (pair && typeof pair.currentRoundTripTime === 'number') rttMs = pair.currentRoundTripTime * 1000
    }

    const reason = this.local ? String(rtp.qualityLimitationReason ?? 'none') : 'none'
    return {
      width: Number(rtp.frameWidth) || 0,
      height: Number(rtp.frameHeight) || 0,
      fps: Math.round(Number(rtp.framesPerSecond) || 0),
      bitrateKbps: Math.max(0, Math.round(bitrateKbps)),
      codec,
      engine: prettyEngine(engine),
      lossPct,
      rttMs,
      jitterMs,
      limitation: reason !== 'none' ? (LIMITATION[reason] ?? reason) : null
    }
  }
}

function prettyEngine(impl: string): string {
  if (!impl) return ''
  if (/MediaFoundation|D3D11|NVENC|NVDEC|DXVA|VAAPI|Hardware|ExternalDecoder|ExternalEncoder/i.test(impl)) return 'GPU'
  if (/libvpx|libaom|dav1d|OpenH264|FFmpeg|SVT/i.test(impl)) return 'CPU'
  return impl
}
