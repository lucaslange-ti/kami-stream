import { kami } from './api'

/**
 * AudioWorklet que toca o PCM vindo do auxiliar nativo com um pequeno buffer anti-engasgo.
 * Pré-bufferiza ~30 ms; se acumular mais de 150 ms, descarta o excesso para manter a latência baixa.
 */
const WORKLET_SOURCE = `
class PcmPlayer extends AudioWorkletProcessor {
  constructor() {
    super();
    this.cap = 48000;                        // 1 s de frames
    this.buf = new Float32Array(this.cap * 2);
    this.read = 0;
    this.count = 0;                           // frames disponíveis
    this.started = false;
    this.prebuffer = 1440;                    // 30 ms
    this.maxLatency = 7200;                   // 150 ms
    this.port.onmessage = (e) => this.push(e.data);
  }
  push(data) {
    const frames = data.length >> 1;
    for (let i = 0; i < frames; i++) {
      if (this.count === this.cap) { this.read = (this.read + 1) % this.cap; this.count--; }
      const w = ((this.read + this.count) % this.cap) * 2;
      this.buf[w] = data[i * 2];
      this.buf[w + 1] = data[i * 2 + 1];
      this.count++;
    }
    if (this.count > this.maxLatency) {
      const drop = this.count - this.prebuffer;
      this.read = (this.read + drop) % this.cap;
      this.count -= drop;
    }
  }
  process(_inputs, outputs) {
    const out = outputs[0];
    const L = out[0];
    const R = out[1] || out[0];
    const n = L.length;
    if (!this.started) {
      if (this.count >= this.prebuffer) this.started = true;
      else { L.fill(0); R.fill(0); return true; }
    }
    const avail = Math.min(n, this.count);
    for (let i = 0; i < avail; i++) {
      const r = ((this.read + i) % this.cap) * 2;
      L[i] = this.buf[r];
      R[i] = this.buf[r + 1];
    }
    for (let i = avail; i < n; i++) { L[i] = 0; R[i] = 0; }
    this.read = (this.read + avail) % this.cap;
    this.count -= avail;
    if (avail < n) this.started = false;     // faltou áudio: volta a pré-bufferizar
    return true;
  }
}
registerProcessor('pcm-player', PcmPlayer);
`

export class PcmBridge {
  private constructor(
    private ctx: AudioContext,
    private node: AudioWorkletNode,
    readonly track: MediaStreamTrack,
    private unsubscribe: () => void
  ) {}

  static async create(): Promise<PcmBridge> {
    const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' })
    const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'application/javascript' }))
    try {
      await ctx.audioWorklet.addModule(url)
    } finally {
      URL.revokeObjectURL(url)
    }
    const node = new AudioWorkletNode(ctx, 'pcm-player', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2]
    })
    const dest = ctx.createMediaStreamDestination()
    dest.channelCount = 2
    node.connect(dest)
    await ctx.resume()
    const unsubscribe = kami.audio.onPcm((pcm) => node.port.postMessage(pcm, [pcm.buffer]))
    return new PcmBridge(ctx, node, dest.stream.getAudioTracks()[0], unsubscribe)
  }

  async close(): Promise<void> {
    this.unsubscribe()
    this.track.stop()
    this.node.disconnect()
    await this.ctx.close().catch(() => undefined)
  }
}
