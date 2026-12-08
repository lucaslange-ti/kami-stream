/**
 * No Chromium/Windows, o H.264 "Constrained Baseline" (o primeiro perfil oferecido por padrão) é
 * codificado por software, enquanto o perfil High usa a placa de vídeo (NVENC/AMF/QuickSync).
 * Aqui reordenamos as ofertas SDP para que o H.264 High venha antes dos outros perfis H.264,
 * garantindo codificação por hardware: mais FPS, menos CPU e melhor qualidade por Mb/s.
 */

function reorderVideoSection(section: string): string {
  const lines = section.split('\r\n')
  const mIdx = lines.findIndex((l) => l.startsWith('m=video'))
  if (mIdx < 0) return section
  const mParts = lines[mIdx].split(' ')
  const payloads = mParts.slice(3)

  const h264 = new Set<string>()
  const profile = new Map<string, string>()
  for (const l of lines) {
    const rtp = /^a=rtpmap:(\d+) H264\/90000/i.exec(l)
    if (rtp) h264.add(rtp[1])
    const fmtp = /^a=fmtp:(\d+) .*profile-level-id=([0-9a-f]{6})/i.exec(l)
    if (fmtp) profile.set(fmtp[1], fmtp[2].toLowerCase())
  }
  if (h264.size < 2) return section

  const rank = (pt: string): number => {
    const p = profile.get(pt) ?? ''
    if (p.startsWith('64')) return 0 // High
    if (p.startsWith('4d')) return 1 // Main
    return 2 // Baseline / Constrained Baseline
  }
  const h264Slots = payloads.map((pt, i) => (h264.has(pt) ? i : -1)).filter((i) => i >= 0)
  const sorted = h264Slots.map((i) => payloads[i]).sort((a, b) => rank(a) - rank(b))
  h264Slots.forEach((slot, k) => (payloads[slot] = sorted[k]))
  lines[mIdx] = [...mParts.slice(0, 3), ...payloads].join(' ')
  return lines.join('\r\n')
}

export function preferH264High(sdp: string): string {
  const sections = sdp.split(/(?=\r\nm=)/)
  return sections.map((s) => (s.includes('m=video') ? reorderVideoSection(s) : s)).join('')
}

let installed = false

export function installCodecPreference(): void {
  if (installed) return
  installed = true
  const original = RTCPeerConnection.prototype.createOffer
  RTCPeerConnection.prototype.createOffer = async function (this: RTCPeerConnection, ...args: unknown[]) {
    const offer = (await (original as (...a: unknown[]) => Promise<RTCSessionDescriptionInit>).apply(this, args)) as RTCSessionDescriptionInit
    if (!offer?.sdp) return offer
    return { type: offer.type, sdp: preferH264High(offer.sdp) }
  } as typeof RTCPeerConnection.prototype.createOffer
}
