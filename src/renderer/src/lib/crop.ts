import type { Region } from '../../../shared/types'

// APIs do Chromium (Insertable Streams) ainda fora do lib.dom do TypeScript.
declare class MediaStreamTrackProcessor<T> {
  constructor(init: { track: MediaStreamTrack; maxBufferSize?: number })
  readonly readable: ReadableStream<T>
}
declare class MediaStreamTrackGenerator<T> extends MediaStreamTrack {
  constructor(init: { kind: 'video' | 'audio' })
  readonly writable: WritableStream<T>
}

const even = (n: number): number => Math.max(0, Math.floor(n / 2) * 2)

/**
 * Recorta cada quadro da captura de tela para a região escolhida.
 * O recorte é feito com `visibleRect` (sem cópia na CPU): o quadro continua na GPU até o encoder.
 */
export function cropTrack(source: MediaStreamTrack, region: Region): { track: MediaStreamTrack; stop: () => void } {
  const processor = new MediaStreamTrackProcessor<VideoFrame>({ track: source, maxBufferSize: 2 })
  const generator = new MediaStreamTrackGenerator<VideoFrame>({ kind: 'video' })
  generator.contentHint = source.contentHint
  const abort = new AbortController()

  const transform = new TransformStream<VideoFrame, VideoFrame>({
    transform(frame, controller) {
      try {
        const vr = frame.visibleRect ?? { x: 0, y: 0, width: frame.codedWidth, height: frame.codedHeight }
        // Formatos com subamostragem de cor (NV12/I420) exigem posição e tamanho pares.
        const x = even(vr.x + region.x * vr.width)
        const y = even(vr.y + region.y * vr.height)
        const width = Math.max(2, even(Math.min(region.w * vr.width, vr.x + vr.width - x)))
        const height = Math.max(2, even(Math.min(region.h * vr.height, vr.y + vr.height - y)))
        controller.enqueue(new VideoFrame(frame, { visibleRect: { x, y, width, height }, displayWidth: width, displayHeight: height }))
      } finally {
        frame.close()
      }
    }
  })

  processor.readable
    .pipeThrough(transform, { signal: abort.signal })
    .pipeTo(generator.writable, { signal: abort.signal })
    .catch(() => undefined)

  const stop = (): void => {
    abort.abort()
    generator.stop()
    source.stop()
  }
  source.addEventListener('ended', () => generator.stop())
  return { track: generator, stop }
}
