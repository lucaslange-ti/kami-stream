import { FaceDetector, FaceLandmarker, FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision'
import type { CameraFx } from '../../../shared/types'
import { BACKGROUND_BY_ID, FILTER_BY_ID, loadCustomBackground, paintFill } from './camera-filters'
import { LandmarkSmoother, drawMakeup, makeupActive } from './face-makeup'

// APIs do Chromium (Insertable Streams) ainda fora do lib.dom do TypeScript.
declare class MediaStreamTrackProcessor<T> {
  constructor(init: { track: MediaStreamTrack; maxBufferSize?: number })
  readonly readable: ReadableStream<T>
}
declare class MediaStreamTrackGenerator<T> extends MediaStreamTrack {
  constructor(init: { kind: 'video' | 'audio' })
  readonly writable: WritableStream<T>
}

/**
 * Efeitos da câmera, quadro a quadro, antes de transmitir:
 *  1. enquadramento (recorte, zoom/posição, girar, espelhar) — com enquadramento automático pelo rosto (IA)
 *  2. fundo desfocado ou trocado por imagem (segmentação de pessoa, IA)
 *  3. suavizar pele (só na região do rosto quando ele é detectado)
 *  4. aprimoramento automático (IA): exposição medida no rosto, balanço de branco, níveis + nitidez (WebGL)
 *     + compensar luz da tela (IA): exposição/cor do rosto corrigidas rápido quando o monitor clareia/escurece
 *  5. maquiagem (pontos do rosto, IA)
 *  6. filtro + ajustes de cor; vinheta e granulado
 * Tudo neutro → o quadro passa direto, sem custo.
 */

// ───────────── IA (MediaPipe) ─────────────

const ASSETS = 'kami-asset://mp'
let visionPromise: Promise<{ segmenter: ImageSegmenter | null; face: FaceDetector | null }> | null = null

async function createWithFallback<T>(make: (delegate: 'GPU' | 'CPU') => Promise<T>): Promise<T | null> {
  try {
    return await make('GPU')
  } catch {
    try {
      return await make('CPU')
    } catch (e) {
      console.warn('[camera-fx] IA indisponível:', e)
      return null
    }
  }
}

type Fileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>
let filesetPromise: Promise<Fileset> | null = null
function fileset(): Promise<Fileset> {
  filesetPromise ??= FilesetResolver.forVisionTasks(`${ASSETS}/wasm`).catch((e) => {
    filesetPromise = null
    throw e
  })
  return filesetPromise
}

let landmarkerPromise: Promise<FaceLandmarker | null> | null = null

/** Pontos do rosto (478), carregado só quando a maquiagem é usada. */
function landmarker(): Promise<FaceLandmarker | null> {
  landmarkerPromise ??= fileset()
    .then((files) =>
      createWithFallback((delegate) =>
        FaceLandmarker.createFromOptions(files, {
          baseOptions: { modelAssetPath: `${ASSETS}/models/face_landmarker.task`, delegate },
          runningMode: 'VIDEO',
          numFaces: 1,
          minFaceDetectionConfidence: 0.5,
          minFacePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5
        })
      )
    )
    .then((lm) => {
      if (!lm) landmarkerPromise = null
      return lm
    })
    .catch((e) => {
      console.warn('[camera-fx] falha ao carregar os pontos do rosto:', e)
      landmarkerPromise = null
      return null
    })
  return landmarkerPromise
}

function vision(): Promise<{ segmenter: ImageSegmenter | null; face: FaceDetector | null }> {
  visionPromise ??= (async () => {
    const files = await fileset()
    const segmenter = await createWithFallback((delegate) =>
      ImageSegmenter.createFromOptions(files, {
        baseOptions: { modelAssetPath: `${ASSETS}/models/selfie_segmenter.tflite`, delegate },
        runningMode: 'VIDEO',
        outputConfidenceMasks: true,
        outputCategoryMask: false
      })
    )
    const face = await createWithFallback((delegate) =>
      FaceDetector.createFromOptions(files, {
        baseOptions: { modelAssetPath: `${ASSETS}/models/blaze_face_short_range.tflite`, delegate },
        runningMode: 'VIDEO',
        minDetectionConfidence: 0.5
      })
    )
    return { segmenter, face }
  })().catch((e) => {
    console.warn('[camera-fx] falha ao carregar a IA:', e)
    visionPromise = null
    return { segmenter: null, face: null }
  })
  return visionPromise
}

// ───────────── passe WebGL: aprimoramento automático + nitidez ─────────────

const VERT = `#version 300 es
in vec2 p; out vec2 uv;
void main() { uv = vec2((p.x + 1.0) * 0.5, (1.0 - p.y) * 0.5); gl_Position = vec4(p, 0.0, 1.0); }`

/**
 * Para desenhar numa textura (framebuffer): sem inverter o eixo Y, assim a linha 0 da textura
 * continua sendo o topo da imagem, igual às texturas enviadas do canvas.
 */
const VERT_FBO = `#version 300 es
in vec2 p; out vec2 uv;
void main() { uv = vec2((p.x + 1.0) * 0.5, (p.y + 1.0) * 0.5); gl_Position = vec4(p, 0.0, 1.0); }`

/** Redutor de chuvisco: suavização que preserva bordas + média no tempo só onde nada se mexeu. */
const DENOISE = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D cur; uniform sampler2D hist; uniform vec2 px; uniform float strength; uniform float hasHist;
void main() {
  vec3 c = texture(cur, uv).rgb;
  float sig = 0.05 + 0.09 * strength;
  vec3 acc = c; float wsum = 1.0;
  for (int dx = -2; dx <= 2; dx++) {
    for (int dy = -2; dy <= 2; dy++) {
      if (dx == 0 && dy == 0) continue;
      vec3 s = texture(cur, uv + vec2(float(dx), float(dy)) * px).rgb;
      float d = distance(s, c);
      float w = exp(-(d * d) / (2.0 * sig * sig)) * exp(-float(dx * dx + dy * dy) / 4.5);
      acc += s * w; wsum += w;
    }
  }
  vec3 sp = mix(c, acc / wsum, strength);
  if (hasHist > 0.5) {
    vec3 h = texture(hist, uv).rgb;
    float diff = distance(sp, h);
    // Diferença pequena = chuvisco (mistura muito com o quadro anterior); grande = movimento (usa o atual).
    float k = strength * 0.88 * (1.0 - smoothstep(0.025, 0.11, diff));
    sp = mix(sp, h, k);
  }
  o = vec4(sp, 1.0);
}`

const COLOR = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D tex; uniform vec2 px;
uniform vec3 gain; uniform float black; uniform float white; uniform float gamma; uniform float sharp;
uniform float expo; uniform float knee;
vec3 softClip(vec3 x) {
  // Acima do "joelho" os realces são comprimidos em vez de estourar.
  vec3 over = max(x - knee, 0.0);
  float r = max(1.0 - knee, 0.001);
  return min(x, vec3(knee)) + r * (1.0 - exp(-over / r));
}
void main() {
  vec3 c = texture(tex, uv).rgb;
  if (sharp > 0.0) {
    vec3 b = (texture(tex, uv + vec2(px.x, 0.0)).rgb + texture(tex, uv - vec2(px.x, 0.0)).rgb +
              texture(tex, uv + vec2(0.0, px.y)).rgb + texture(tex, uv - vec2(0.0, px.y)).rgb) * 0.25;
    c = c + (c - b) * sharp;
  }
  c = c * gain * expo;
  if (knee < 0.999) c = softClip(c);
  c = clamp((c - black) / max(0.05, white - black), 0.0, 1.0);
  c = pow(c, vec3(gamma));
  o = vec4(c, 1.0);
}`

interface GlParams {
  gain: [number, number, number]
  black: number
  white: number
  gamma: number
  sharp: number
  denoise: number
  /** Exposição (multiplicador) e início da compressão dos realces (1 = sem compressão). */
  expo: number
  knee: number
}

class GlPass {
  readonly canvas = new OffscreenCanvas(2, 2)
  private gl: WebGL2RenderingContext
  private denoiseProg: WebGLProgram
  private colorProg: WebGLProgram
  private srcTex: WebGLTexture
  private outTex: WebGLTexture
  private histTex: WebGLTexture
  private fbo: WebGLFramebuffer
  private hasHist = false
  private w = 0
  private h = 0

  constructor() {
    const gl = this.canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true })
    if (!gl) throw new Error('WebGL2 indisponível')
    this.gl = gl
    const sh = (type: number, src: string): WebGLShader => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader')
      return s
    }
    const program = (frag: string, vert = VERT): WebGLProgram => {
      const prog = gl.createProgram()!
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, vert))
      gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, frag))
      gl.bindAttribLocation(prog, 0, 'p')
      gl.linkProgram(prog)
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link')
      return prog
    }
    this.denoiseProg = program(DENOISE, VERT_FBO)
    this.colorProg = program(COLOR)
    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    const tex = (): WebGLTexture => {
      const t = gl.createTexture()!
      gl.bindTexture(gl.TEXTURE_2D, t)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      return t
    }
    this.srcTex = tex()
    this.outTex = tex()
    this.histTex = tex()
    this.fbo = gl.createFramebuffer()!
  }

  private resize(w: number, h: number): void {
    if (w === this.w && h === this.h) return
    const gl = this.gl
    this.w = w
    this.h = h
    this.canvas.width = w
    this.canvas.height = h
    for (const t of [this.outTex, this.histTex]) {
      gl.bindTexture(gl.TEXTURE_2D, t)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.outTex, 0)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    this.hasHist = false
  }

  run(src: OffscreenCanvas, p: GlParams): OffscreenCanvas {
    const gl = this.gl
    const { width: w, height: h } = src
    this.resize(w, h)
    gl.viewport(0, 0, w, h)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src)

    let colorInput = this.srcTex
    if (p.denoise > 0) {
      // 1) redutor de chuvisco → outTex (no framebuffer), depois vira o histórico do próximo quadro
      gl.useProgram(this.denoiseProg)
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, this.histTex)
      gl.uniform1i(gl.getUniformLocation(this.denoiseProg, 'cur'), 0)
      gl.uniform1i(gl.getUniformLocation(this.denoiseProg, 'hist'), 1)
      gl.uniform2f(gl.getUniformLocation(this.denoiseProg, 'px'), 1 / w, 1 / h)
      gl.uniform1f(gl.getUniformLocation(this.denoiseProg, 'strength'), p.denoise)
      gl.uniform1f(gl.getUniformLocation(this.denoiseProg, 'hasHist'), this.hasHist ? 1 : 0)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      gl.bindTexture(gl.TEXTURE_2D, this.histTex)
      gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, w, h)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      this.hasHist = true
      colorInput = this.outTex
    } else this.hasHist = false

    // 2) aprimoramento + nitidez → tela
    gl.useProgram(this.colorProg)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, colorInput)
    const u = (n: string): WebGLUniformLocation | null => gl.getUniformLocation(this.colorProg, n)
    gl.uniform1i(u('tex'), 0)
    gl.uniform2f(u('px'), 1 / w, 1 / h)
    gl.uniform3f(u('gain'), ...p.gain)
    gl.uniform1f(u('black'), p.black)
    gl.uniform1f(u('white'), p.white)
    gl.uniform1f(u('gamma'), p.gamma)
    gl.uniform1f(u('sharp'), p.sharp)
    gl.uniform1f(u('expo'), p.expo)
    gl.uniform1f(u('knee'), p.knee)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    return this.canvas
  }
}

// ───────────── utilidades ─────────────

/** Menor zoom (zoom out por software). */
export const ZOOM_MIN = 0.6

const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2)
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const ema = (prev: number, next: number, k: number): number => prev + (next - prev) * k

type Ctx = OffscreenCanvasRenderingContext2D

function canvas2d(w = 2, h = 2, opts?: CanvasRenderingContext2DSettings): [OffscreenCanvas, Ctx] {
  const c = new OffscreenCanvas(w, h)
  return [c, c.getContext('2d', opts) as Ctx]
}

function fit(c: OffscreenCanvas, w: number, h: number): void {
  if (c.width !== w || c.height !== h) {
    c.width = w
    c.height = h
  }
}

/** Tudo neutro: o quadro pode passar direto. */
function isNeutral(fx: CameraFx): boolean {
  const c = fx.crop
  return (
    Math.abs(fx.zoom - 1) < 0.001 &&
    !fx.denoise &&
    !fx.lowLight &&
    !fx.rotate &&
    !fx.flipH &&
    !fx.flipV &&
    !c.top &&
    !c.bottom &&
    !c.left &&
    !c.right &&
    fx.background === 'none' &&
    (fx.filter === 'none' || fx.filterStrength <= 0) &&
    fx.brightness === 1 &&
    fx.contrast === 1 &&
    fx.saturation === 1 &&
    !fx.hue &&
    !fx.warmth &&
    !fx.sharpness &&
    !fx.vignette &&
    !fx.grain &&
    !fx.smoothSkin &&
    !fx.autoEnhance &&
    !fx.autoFrame &&
    !fx.screenLight &&
    !makeupActive(fx.makeup)
  )
}

interface FaceBox {
  x: number
  y: number
  w: number
  h: number
}

// ───────────── processador ─────────────

export class CameraProcessor {
  readonly track: MediaStreamTrack
  private frozen = false
  private lastOut: VideoFrame | null = null

  // canvases das etapas
  private frame = canvas2d()
  private person = canvas2d()
  private comp = canvas2d()
  private out = canvas2d()
  private mask = canvas2d(256, 256)
  /** Cópia reduzida do quadro para a segmentação (a máscara sai do mesmo tamanho). */
  private segInput = canvas2d(256, 144)
  private small = canvas2d(64, 36, { willReadFrequently: true })
  private pixel = canvas2d()
  private grain: OffscreenCanvas | null = null
  private gl: GlPass | null = null
  private glFailed = false

  // IA
  private ai: { segmenter: ImageSegmenter | null; face: FaceDetector | null } | null = null
  private aiLoading = false
  private faceRaw: FaceBox | null = null // em coordenadas normalizadas do quadro original
  private faceSeen = 0
  private frameNo = 0
  private lastTs = 0
  private maskData: ImageData | null = null
  private segEvery = 1
  private bgCache: { key: string; canvas: OffscreenCanvas } | null = null
  private customBg: ImageBitmap | null = null
  private customBgSrc: string | null = null

  // estado suavizado
  private view = { cx: 0.5, cy: 0.5, zoom: 1 }
  private auto = { r: 1, g: 1, b: 1, black: 0, white: 1, gamma: 1 }
  /** Luz da tela: exposição e cor atuais (rápidas) e cor de referência do rosto (lenta). */
  private screen = { expo: 1, knee: 1, r: 1, g: 1, b: 1, refRg: 0, refBg: 0 }

  // maquiagem
  private marks: FaceLandmarker | null = null
  private marksLoading = false
  private marksSmooth = new LandmarkSmoother()
  private marksPts: Float32Array | null = null
  private marksSeen = 0
  private makeupCanvas = canvas2d()

  // leitura da câmera (a fonte pode ser trocada sem mexer na faixa publicada)
  private writer: WritableStreamDefaultWriter<VideoFrame>
  private reader: ReadableStreamDefaultReader<VideoFrame> | null = null
  private stopped = false
  private reopening = false
  private readonly onSourceEnded = (): void => {
    if (!this.reopening) this.stop()
  }

  // faixa cortada/duplicada que algumas câmeras entregam ao abrir
  private seamCanvas = canvas2d(192, 108, { willReadFrequently: true })
  private seamHits = new Map<number, number>()
  private openedAt = 0
  private rawNo = 0
  private glitchRetries = 0
  /** A câmera abriu com a faixa bugada na lateral (quem usa decide reabrir). */
  onGlitch: () => void = () => undefined

  constructor(
    private source: MediaStreamTrack,
    private getFx: () => CameraFx,
    private onAiError: (msg: string) => void = () => undefined
  ) {
    const generator = new MediaStreamTrackGenerator<VideoFrame>({ kind: 'video' })
    generator.contentHint = 'motion'
    this.track = generator
    this.writer = generator.writable.getWriter()
    this.attach(source)
  }

  private attach(src: MediaStreamTrack): void {
    this.source = src
    src.addEventListener('ended', this.onSourceEnded)
    const reader = new MediaStreamTrackProcessor<VideoFrame>({ track: src, maxBufferSize: 2 }).readable.getReader()
    this.reader = reader
    this.openedAt = performance.now()
    this.seamHits.clear()
    void this.pump(reader)
  }

  private async pump(reader: ReadableStreamDefaultReader<VideoFrame>): Promise<void> {
    while (!this.stopped && this.reader === reader) {
      let res: ReadableStreamReadResult<VideoFrame>
      try {
        res = await reader.read()
      } catch {
        break
      }
      if (res.done) break
      const frame = res.value
      if (this.stopped || this.reader !== reader) {
        frame.close()
        break
      }
      let out: VideoFrame | null = null
      try {
        this.checkSeam(frame)
        out = this.process(frame)
      } catch (e) {
        console.warn('[camera-fx]', e)
      }
      if (out !== frame) frame.close()
      if (!out) continue
      try {
        await this.writer.write(out)
      } catch {
        break
      }
    }
  }

  /** Fecha a câmera e abre de novo (a faixa publicada continua a mesma; os amigos só veem uma pausa curta). */
  async reopen(open: () => Promise<MediaStreamTrack>): Promise<void> {
    if (this.stopped || this.reopening) return
    this.reopening = true
    try {
      const old = this.source
      old.removeEventListener('ended', this.onSourceEnded)
      const oldReader = this.reader
      this.reader = null
      await oldReader?.cancel().catch(() => undefined)
      old.stop()
      // Fechar antes de abrir: reaproveitar a mesma captura manteria o defeito.
      await new Promise((r) => setTimeout(r, 300))
      const fresh = await open()
      if (this.stopped) {
        fresh.stop()
        return
      }
      this.attach(fresh)
    } finally {
      this.reopening = false
    }
  }

  /**
   * Detecta a "emenda" que câmeras simples às vezes entregam ao abrir: uma linha vertical reta,
   * de cima a baixo, perto de uma lateral, com um pedaço da imagem deslocado. Só nos primeiros
   * segundos depois de abrir, e precisa aparecer em várias amostras no mesmo lugar.
   */
  private checkSeam(frame: VideoFrame): void {
    this.rawNo++
    if (this.glitchRetries >= 2 || this.rawNo % 8 !== 0 || performance.now() - this.openedAt > 12000) return
    const W = 192
    const H = Math.max(48, Math.round((W * frame.displayHeight) / Math.max(1, frame.displayWidth)))
    const [c, ctx] = this.seamCanvas
    fit(c, W, H)
    ctx.drawImage(frame, 0, 0, W, H)
    const d = ctx.getImageData(0, 0, W, H).data
    const lum = new Float32Array(W * H)
    for (let i = 0; i < W * H; i++) lum[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]
    const frac = new Float32Array(W)
    for (let x = 1; x < W; x++) {
      let n = 0
      for (let y = 0; y < H; y++) if (Math.abs(lum[y * W + x] - lum[y * W + x - 1]) > 24) n++
      frac[x] = n / H
    }
    const sorted = Array.from(frac).sort((a, b) => a - b)
    const median = sorted[Math.floor(W / 2)]
    let best = -1
    for (let x = 2; x < W - 2; x++) {
      const nearEdge = x < W * 0.22 || x > W * 0.78
      if (!nearEdge) continue
      if (best < 0 || frac[x] > frac[best]) best = x
    }
    if (best < 0 || frac[best] < 0.75 || frac[best] < median * 5 + 0.1) return
    const bucket = best >> 1
    const hits = (this.seamHits.get(bucket) ?? 0) + 1
    this.seamHits.set(bucket, hits)
    if (hits >= 3) {
      this.glitchRetries++
      this.seamHits.clear()
      this.openedAt = performance.now()
      this.onGlitch()
    }
  }

  setFrozen(on: boolean): void {
    this.frozen = on
    if (!on) {
      this.lastOut?.close()
      this.lastOut = null
    }
  }

  get isFrozen(): boolean {
    return this.frozen
  }

  /** Foto do último quadro já enquadrado (miniaturas dos filtros no painel). */
  async snapshot(): Promise<string | null> {
    const c = this.frame[0]
    if (c.width < 8) return null
    const [s, ctx] = canvas2d(240, Math.round((240 * c.height) / c.width))
    ctx.drawImage(c, 0, 0, s.width, s.height)
    const blob = await s.convertToBlob({ type: 'image/jpeg', quality: 0.8 })
    return await new Promise((resolve) => {
      const r = new FileReader()
      r.onload = () => resolve(r.result as string)
      r.readAsDataURL(blob)
    })
  }

  stop(): void {
    if (this.stopped) return
    this.stopped = true
    void this.reader?.cancel().catch(() => undefined)
    this.reader = null
    void this.writer.close().catch(() => undefined)
    this.track.stop()
    this.source.stop()
    this.lastOut?.close()
    this.lastOut = null
  }

  private ensureAi(): void {
    if (this.ai || this.aiLoading) return
    this.aiLoading = true
    void vision().then((v) => {
      this.ai = v
      this.aiLoading = false
      if (!v.segmenter || !v.face) this.onAiError('Não foi possível carregar a IA da câmera neste computador')
    })
  }

  private ensureMarks(): void {
    if (this.marks || this.marksLoading) return
    this.marksLoading = true
    void landmarker().then((lm) => {
      this.marks = lm
      if (!lm) {
        this.onAiError('Não foi possível carregar a IA da maquiagem neste computador')
        // tenta de novo daqui a um tempo (não a cada quadro)
        setTimeout(() => (this.marksLoading = false), 15000)
      } else this.marksLoading = false
    })
  }

  /**
   * Luz da tela: mede o rosto a cada quadro e calcula, rápido, a exposição que o deixa num
   * brilho constante (clareia quando a tela escurece, segura quando ela clareia) e tira o tom que a
   * cor da tela joga no rosto, comparando com a cor "normal" do rosto (média lenta).
   * Mede a imagem antes da correção: não realimenta a si mesma (sem oscilar).
   */
  private measureScreen(src: OffscreenCanvas, face: FaceBox | null): void {
    const [s, sctx] = this.small
    const sw = 64
    const shh = Math.max(16, Math.round((64 * src.height) / src.width))
    fit(s, sw, shh)
    sctx.drawImage(src, 0, 0, sw, shh)
    const d = sctx.getImageData(0, 0, sw, shh).data
    // Região: o miolo do rosto (sem cabelo/fundo); sem rosto, o centro da imagem.
    let x0: number, x1: number, y0: number, y1: number
    if (face && face.w > 4) {
      x0 = ((face.x + face.w * 0.2) / src.width) * sw
      x1 = ((face.x + face.w * 0.8) / src.width) * sw
      y0 = ((face.y + face.h * 0.25) / src.height) * shh
      y1 = ((face.y + face.h * 0.85) / src.height) * shh
    } else {
      x0 = sw * 0.3
      x1 = sw * 0.7
      y0 = shh * 0.25
      y1 = shh * 0.75
    }
    const X0 = clamp(Math.floor(x0), 0, sw - 1)
    const X1 = clamp(Math.ceil(x1), X0 + 1, sw)
    const Y0 = clamp(Math.floor(y0), 0, shh - 1)
    const Y1 = clamp(Math.ceil(y1), Y0 + 1, shh)
    let lum = 0
    let r = 0
    let g = 0
    let b = 0
    let clip = 0
    let n = 0
    for (let y = Y0; y < Y1; y++) {
      for (let x = X0; x < X1; x++) {
        const i = (y * sw + x) * 4
        const l = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255
        lum += l
        r += d[i]
        g += d[i + 1]
        b += d[i + 2]
        if (l > 0.95) clip++
        n++
      }
    }
    if (!n) return
    lum /= n
    const clipFrac = clip / n
    const target = 0.48
    let expo = Math.pow(target / Math.max(0.02, lum), 0.9)
    // Rosto estourado: a média engana (está "preso" no branco), então segura mais.
    if (clipFrac > 0.08) expo *= 1 - Math.min(0.35, clipFrac * 0.6)
    expo = clamp(expo, 0.55, 3.2)
    // Ao clarear, comprime os realces para o fundo/tela não estourarem junto.
    const knee = expo > 1 ? Math.max(0.7, 1 - (expo - 1) * 0.45) : 1
    const k = face ? 0.3 : 0.15
    const sl = this.screen
    sl.expo = ema(sl.expo, expo, k)
    sl.knee = ema(sl.knee, knee, k)

    // Cor: compara a proporção R/G e B/G do rosto com a de referência.
    if (face && g > 0 && lum > 0.06 && clipFrac < 0.3) {
      const rg = r / g
      const bg = b / g
      if (!sl.refRg) {
        sl.refRg = rg
        sl.refBg = bg
      } else {
        sl.refRg = ema(sl.refRg, rg, 0.008)
        sl.refBg = ema(sl.refBg, bg, 0.008)
      }
      let gr = clamp(sl.refRg / rg, 0.85, 1.18)
      let gb = clamp(sl.refBg / bg, 0.85, 1.18)
      let gg = 1
      // Mantém o brilho (só muda a cor).
      const norm = 0.299 * gr + 0.587 * gg + 0.114 * gb
      gr /= norm
      gg /= norm
      gb /= norm
      sl.r = ema(sl.r, gr, 0.3)
      sl.g = ema(sl.g, gg, 0.3)
      sl.b = ema(sl.b, gb, 0.3)
    } else {
      sl.r = ema(sl.r, 1, 0.1)
      sl.g = ema(sl.g, 1, 0.1)
      sl.b = ema(sl.b, 1, 0.1)
    }
  }

  private timestamp(frame: VideoFrame): number {
    // MediaPipe exige tempo sempre crescente (ms).
    const ts = Math.max(this.lastTs + 1, Math.round((frame.timestamp ?? performance.now() * 1000) / 1000))
    this.lastTs = ts
    return ts
  }

  private process(frame: VideoFrame): VideoFrame | null {
    if (this.frozen && this.lastOut) {
      return new VideoFrame(this.lastOut, { timestamp: frame.timestamp })
    }
    const fx = this.getFx()
    if (isNeutral(fx)) {
      if (this.frozen) {
        this.lastOut = new VideoFrame(frame, { timestamp: frame.timestamp })
      }
      return frame
    }
    this.frameNo++
    // "Pouca luz" = aprimoramento automático + clarear + redutor de chuvisco forte.
    const autoEnhance = fx.autoEnhance || fx.lowLight
    const denoise = Math.max(clamp(fx.denoise, 0, 1), fx.lowLight ? 0.65 : 0)
    const makeup = makeupActive(fx.makeup)
    const wantsFace = autoEnhance || fx.autoFrame || fx.smoothSkin > 0 || fx.screenLight
    const needsAi = fx.background !== 'none' || wantsFace
    if (needsAi) this.ensureAi()
    if (makeup) this.ensureMarks()
    const ts = this.timestamp(frame)

    const srcW = frame.displayWidth
    const srcH = frame.displayHeight

    // ── pontos do rosto (maquiagem), todo quadro ──
    let usedMarks = false
    if (makeup && this.marks) {
      try {
        const res = this.marks.detectForVideo(frame, ts)
        const lm = res.faceLandmarks[0]
        if (lm && lm.length >= 468) {
          this.marksPts = this.marksSmooth.update(lm)
          this.marksSeen = this.frameNo
          // A caixa do rosto sai de graça dos pontos (dispensa o detector).
          let x0 = 1
          let y0 = 1
          let x1 = 0
          let y1 = 0
          for (const p of lm) {
            if (p.x < x0) x0 = p.x
            if (p.y < y0) y0 = p.y
            if (p.x > x1) x1 = p.x
            if (p.y > y1) y1 = p.y
          }
          this.faceRaw = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
          this.faceSeen = this.frameNo
          usedMarks = true
        } else if (this.frameNo - this.marksSeen > 6) {
          this.marksPts = null
          this.marksSmooth.reset()
        }
      } catch {
        /* quadro descartado pela IA */
      }
    } else if (!makeup && this.marksPts) {
      this.marksPts = null
      this.marksSmooth.reset()
    }

    // ── rosto (IA), ~10 vezes por segundo (15 na luz da tela) ──
    const faceEvery = fx.screenLight ? 2 : 3
    if (!usedMarks && this.ai?.face && wantsFace && this.frameNo % faceEvery === 0) {
      try {
        const det = this.ai.face.detectForVideo(frame, ts)
        const best = det.detections
          .map((d) => d.boundingBox)
          .filter((b): b is NonNullable<typeof b> => !!b)
          .sort((a, b) => b.width * b.height - a.width * a.height)[0]
        if (best) {
          this.faceRaw = { x: best.originX / srcW, y: best.originY / srcH, w: best.width / srcW, h: best.height / srcH }
          this.faceSeen = this.frameNo
        } else if (this.frameNo - this.faceSeen > 45) this.faceRaw = null
      } catch {
        /* quadro descartado pela IA */
      }
    }

    // ── 1. enquadramento ──
    const c = fx.crop
    const cl = clamp(c.left, 0, 0.45) * srcW
    const cr = clamp(c.right, 0, 0.45) * srcW
    const ct = clamp(c.top, 0, 0.45) * srcH
    const cb = clamp(c.bottom, 0, 0.45) * srcH
    const regionW = Math.max(16, srcW - cl - cr)
    const regionH = Math.max(16, srcH - ct - cb)

    // Abaixo de 1× é "zoom out": a imagem inteira encolhe e as bordas são preenchidas.
    const zoomOut = clamp(fx.zoom, ZOOM_MIN, 1)
    let zoom = clamp(fx.zoom, 1, 4)
    let cx = 0.5 + clamp(fx.panX, -1, 1) * 0.5
    let cy = 0.5 + clamp(fx.panY, -1, 1) * 0.5
    if (fx.autoFrame && this.faceRaw) {
      // Rosto ocupando ~38% da altura, um pouco acima do centro.
      const f = this.faceRaw
      const faceH = (f.h * srcH) / regionH
      zoom = clamp((0.38 / Math.max(0.05, faceH)) * zoom, 1, 3)
      cx = ((f.x + f.w / 2) * srcW - cl) / regionW
      cy = ((f.y + f.h * 0.6) * srcH - ct) / regionH
    }
    const k = fx.autoFrame ? 0.08 : 0.5
    this.view.zoom = ema(this.view.zoom, zoom, k)
    this.view.cx = ema(this.view.cx, cx, k)
    this.view.cy = ema(this.view.cy, cy, k)
    const sw = regionW / this.view.zoom
    const sh = regionH / this.view.zoom
    const sx = cl + clamp(this.view.cx * regionW - sw / 2, 0, regionW - sw)
    const sy = ct + clamp(this.view.cy * regionH - sh / 2, 0, regionH - sh)

    const rot = fx.rotate % 360
    const sideways = rot === 90 || rot === 270
    const W = even(sideways ? regionH : regionW)
    const H = even(sideways ? regionW : regionH)
    const [fc, fctx] = this.frame
    fit(fc, W, H)
    fctx.save()
    fctx.translate(W / 2, H / 2)
    fctx.rotate((rot * Math.PI) / 180)
    fctx.scale(fx.flipH ? -1 : 1, fx.flipV ? -1 : 1)
    const dw = sideways ? H : W
    const dh = sideways ? W : H
    if (zoomOut < 0.999) {
      // Preenchimento das bordas: uma "névoa" com as cores do ambiente (desfoque bem forte, sem formas
      // reconhecíveis — nada de rosto fantasma ampliado). A IA também não confunde isso com pessoa.
      const m = H / 4
      fctx.filter = `blur(${Math.round(H / 7)}px) brightness(0.7) saturate(0.85)`
      fctx.drawImage(frame, cl, ct, regionW, regionH, -dw / 2 - m, -dh / 2 - m, dw + m * 2, dh + m * 2)
      fctx.filter = 'none'
      const zw = dw * zoomOut
      const zh = dh * zoomOut
      const ox = clamp(fx.panX, -1, 1) * ((dw - zw) / 2)
      // Apoiada na borda de baixo (o corpo continua até o fim do quadro, como se estivesse mais longe);
      // "Posição vertical" sobe a imagem até o centro.
      const oy = clamp(1 + fx.panY, -1, 1) * ((dh - zh) / 2)
      fctx.drawImage(frame, sx, sy, sw, sh, -zw / 2 + ox, -zh / 2 + oy, zw, zh)
    } else fctx.drawImage(frame, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh)
    fctx.restore()

    // Ponto normalizado da câmera → coordenadas do quadro enquadrado (mesma transformação do desenho).
    let rx = -dw / 2
    let ry = -dh / 2
    let rw = dw
    let rh = dh
    if (zoomOut < 0.999) {
      rw = dw * zoomOut
      rh = dh * zoomOut
      rx = -rw / 2 + clamp(fx.panX, -1, 1) * ((dw - rw) / 2)
      ry = -rh / 2 + clamp(1 + fx.panY, -1, 1) * ((dh - rh) / 2)
    }
    const rad = (rot * Math.PI) / 180
    const cos = Math.round(Math.cos(rad))
    const sin = Math.round(Math.sin(rad))
    const fh = fx.flipH ? -1 : 1
    const fv = fx.flipV ? -1 : 1
    const toFrame = (nx: number, ny: number): { x: number; y: number } => {
      const u = (rx + ((nx * srcW - sx) / sw) * rw) * fh
      const v = (ry + ((ny * srcH - sy) / sh) * rh) * fv
      return { x: W / 2 + u * cos - v * sin, y: H / 2 + u * sin + v * cos }
    }

    // Rosto nas coordenadas do quadro enquadrado.
    let face: FaceBox | null = null
    if (this.faceRaw) {
      const f = this.faceRaw
      const a = toFrame(f.x, f.y)
      const b = toFrame(f.x + f.w, f.y + f.h)
      face = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) }
    }

    // ── 2. fundo ──
    let stage: OffscreenCanvas = fc
    if (fx.background !== 'none' && this.ai?.segmenter) {
      stage = this.composeBackground(fx, ts, W, H)
    }

    // ── 3. suavizar pele ──
    if (fx.smoothSkin > 0) stage = this.smooth(stage, fx.smoothSkin, face, W, H)

    // ── 4. redutor de chuvisco + aprimoramento automático + luz da tela + nitidez (WebGL) ──
    if (fx.screenLight) {
      this.measureScreen(stage, face)
    } else if (this.screen.expo !== 1 || this.screen.refRg) {
      this.screen = { expo: 1, knee: 1, r: 1, g: 1, b: 1, refRg: 0, refBg: 0 }
    }
    // Clarear muito realça o chuvisco: o redutor entra junto, proporcional ao ganho.
    const sl = this.screen
    const denoiseAll = fx.screenLight ? Math.max(denoise, clamp((sl.expo - 1.35) * 0.45, 0, 0.5)) : denoise
    if (autoEnhance || fx.sharpness > 0 || denoiseAll > 0 || fx.screenLight) {
      if (autoEnhance && this.frameNo % 6 === 0) this.measure(stage, face, fx.lowLight, fx.screenLight)
      const a = autoEnhance ? this.auto : { r: 1, g: 1, b: 1, black: 0, white: 1, gamma: 1 }
      const s = fx.screenLight ? sl : { expo: 1, knee: 1, r: 1, g: 1, b: 1 }
      // Nitidez automática menor quando o redutor está forte (senão ela devolve o chuvisco).
      const sharp = clamp(fx.sharpness, 0, 1) * 1.6 + (autoEnhance ? 0.25 * (1 - denoiseAll * 0.7) : 0)
      const glOut = this.runGl(stage, {
        gain: [a.r * s.r, a.g * s.g, a.b * s.b],
        black: a.black,
        white: a.white,
        gamma: a.gamma,
        sharp,
        denoise: denoiseAll,
        expo: s.expo,
        knee: s.knee
      })
      if (glOut) stage = glOut
    }

    // ── 5. maquiagem ──
    if (makeup && this.marksPts) {
      const [mc, mctx] = this.makeupCanvas
      fit(mc, W, H)
      mctx.globalCompositeOperation = 'source-over'
      mctx.globalAlpha = 1
      mctx.filter = 'none'
      mctx.drawImage(stage, 0, 0, W, H)
      const p = this.marksPts
      drawMakeup(mctx, (i) => toFrame(p[i * 2], p[i * 2 + 1]), fx.makeup)
      stage = mc
    }

    // ── 6. filtro + ajustes, vinheta, granulado ──
    const [oc, octx] = this.out
    fit(oc, W, H)
    const filter = FILTER_BY_ID.get(fx.filter) ?? FILTER_BY_ID.get('none')!
    const strength = clamp(fx.filterStrength, 0, 1)
    const adj =
      `brightness(${clamp(fx.brightness * (fx.lowLight ? 1.12 : 1), 0.2, 2.5)}) contrast(${clamp(fx.contrast * (fx.lowLight ? 1.05 : 1), 0.2, 2.5)}) ` +
      `saturate(${clamp(fx.saturation, 0, 3)})` +
      (fx.hue ? ` hue-rotate(${clamp(fx.hue, -180, 180)}deg)` : '')
    octx.globalCompositeOperation = 'source-over'
    octx.globalAlpha = 1
    octx.filter = adj
    octx.drawImage(stage, 0, 0, W, H)
    if (filter.id !== 'none' && strength > 0) {
      octx.globalAlpha = strength
      octx.filter = `${filter.css} ${adj}`.trim()
      octx.drawImage(stage, 0, 0, W, H)
      octx.filter = 'none'
      if (filter.glow) {
        octx.globalCompositeOperation = 'screen'
        octx.globalAlpha = filter.glow * strength
        octx.filter = `blur(${Math.round(H / 90)}px)`
        octx.drawImage(oc, 0, 0)
        octx.filter = 'none'
      }
      for (const layer of filter.layers ?? []) {
        octx.globalCompositeOperation = layer.blend
        octx.globalAlpha = (layer.opacity ?? 1) * strength
        paintFill(octx, layer.fill, W, H)
      }
      octx.globalCompositeOperation = 'source-over'
      if (filter.pixel) {
        const [pc, pctx] = this.pixel
        const block = Math.max(2, Math.round(H * filter.pixel))
        fit(pc, Math.max(2, Math.round(W / block)), Math.max(2, Math.round(H / block)))
        pctx.drawImage(oc, 0, 0, pc.width, pc.height)
        octx.imageSmoothingEnabled = false
        octx.globalAlpha = strength
        octx.drawImage(pc, 0, 0, W, H)
        octx.imageSmoothingEnabled = true
      }
    }
    octx.filter = 'none'
    if (fx.warmth) {
      octx.globalCompositeOperation = 'soft-light'
      octx.globalAlpha = Math.min(1, Math.abs(fx.warmth)) * 0.55
      octx.fillStyle = fx.warmth > 0 ? '#ff8a2a' : '#2a7dff'
      octx.fillRect(0, 0, W, H)
    }
    if (fx.vignette > 0) {
      octx.globalCompositeOperation = 'source-over'
      octx.globalAlpha = 1
      const r = Math.hypot(W, H) / 2
      const g = octx.createRadialGradient(W / 2, H / 2, r * 0.35, W / 2, H / 2, r)
      g.addColorStop(0, 'rgba(0,0,0,0)')
      g.addColorStop(1, `rgba(0,0,0,${clamp(fx.vignette, 0, 1) * 0.85})`)
      octx.fillStyle = g
      octx.fillRect(0, 0, W, H)
    }
    if (fx.grain > 0) {
      octx.globalCompositeOperation = 'overlay'
      octx.globalAlpha = clamp(fx.grain, 0, 1) * 0.5
      const noise = this.noise()
      const ox = Math.floor(Math.random() * 256)
      const oy = Math.floor(Math.random() * 256)
      octx.fillStyle = octx.createPattern(noise, 'repeat')!
      octx.translate(-ox, -oy)
      octx.fillRect(ox, oy, W, H)
      octx.setTransform(1, 0, 0, 1, 0, 0)
    }
    octx.globalCompositeOperation = 'source-over'
    octx.globalAlpha = 1

    const result = new VideoFrame(oc, { timestamp: frame.timestamp ?? 0 })
    if (this.frozen) {
      this.lastOut?.close()
      this.lastOut = new VideoFrame(result, { timestamp: result.timestamp })
    }
    return result
  }

  private composeBackground(fx: CameraFx, ts: number, W: number, H: number): OffscreenCanvas {
    const [fc] = this.frame
    const seg = this.ai!.segmenter!
    // Em PCs mais fracos a segmentação roda a cada 2 quadros (reaproveita a máscara).
    if (!this.maskData || this.frameNo % this.segEvery === 0) {
      const t0 = performance.now()
      const [si, sictx] = this.segInput
      fit(si, 256, Math.max(16, Math.round((256 * H) / W)))
      sictx.drawImage(fc, 0, 0, si.width, si.height)
      try {
        seg.segmentForVideo(si, ts, (res) => {
          const m = res.confidenceMasks?.[0]
          if (!m) return
          const data = m.getAsFloat32Array()
          const mw = m.width
          const mh = m.height
          if (!this.maskData || this.maskData.width !== mw || this.maskData.height !== mh) this.maskData = new ImageData(mw, mh)
          const px = this.maskData.data
          for (let i = 0; i < data.length; i++) {
            // Curva suave: corta o "chiado" das bordas sem deixar o contorno duro.
            const v = clamp((data[i] - 0.25) / 0.5, 0, 1)
            px[i * 4] = 255
            px[i * 4 + 1] = 255
            px[i * 4 + 2] = 255
            px[i * 4 + 3] = v * 255
          }
        })
      } catch {
        /* quadro descartado */
      }
      const took = performance.now() - t0
      this.segEvery = took > 22 ? 2 : 1
    }
    const [mc, mctx] = this.mask
    if (this.maskData) {
      fit(mc, this.maskData.width, this.maskData.height)
      mctx.putImageData(this.maskData, 0, 0)
    }

    // Pessoa recortada.
    const [pc, pctx] = this.person
    fit(pc, W, H)
    pctx.globalCompositeOperation = 'source-over'
    pctx.clearRect(0, 0, W, H)
    pctx.drawImage(fc, 0, 0)
    pctx.globalCompositeOperation = 'destination-in'
    pctx.filter = `blur(${Math.max(1, Math.round(H / 360))}px)`
    pctx.drawImage(mc, 0, 0, W, H)
    pctx.filter = 'none'
    pctx.globalCompositeOperation = 'source-over'

    // Fundo + pessoa por cima.
    const [cc, cctx] = this.comp
    fit(cc, W, H)
    if (fx.background === 'blur') {
      const b = clamp(fx.blur, 2, 40) * (H / 720)
      cctx.filter = `blur(${b}px)`
      // Desenha um pouco maior para as bordas do desfoque não escurecerem.
      cctx.drawImage(fc, -b * 2, -b * 2, W + b * 4, H + b * 4)
      cctx.filter = 'none'
    } else {
      cctx.drawImage(this.backgroundImage(fx.bgImage, W, H), 0, 0)
    }
    cctx.drawImage(pc, 0, 0)
    return cc
  }

  private backgroundImage(id: string, W: number, H: number): OffscreenCanvas {
    const custom = id === 'custom' ? loadCustomBackground() : null
    if (custom && custom !== this.customBgSrc) {
      this.customBgSrc = custom
      // Carrega como <img>: fetch() de "data:" é barrado pela CSP (connect-src) e a imagem nunca aparecia.
      const img = new Image()
      img.src = custom
      void img
        .decode()
        .then(() => createImageBitmap(img))
        .then((bmp) => {
          this.customBg?.close()
          this.customBg = bmp
          this.bgCache = null
        })
        .catch(() => undefined)
    }
    const key = `${custom && this.customBg ? 'custom' : id}:${W}x${H}`
    if (this.bgCache?.key === key) return this.bgCache.canvas
    const [c, ctx] = canvas2d(W, H)
    if (custom && this.customBg) {
      // "cover": preenche tudo mantendo a proporção.
      const s = Math.max(W / this.customBg.width, H / this.customBg.height)
      const w = this.customBg.width * s
      const h = this.customBg.height * s
      ctx.drawImage(this.customBg, (W - w) / 2, (H - h) / 2, w, h)
    } else {
      const preset = BACKGROUND_BY_ID.get(id) ?? BACKGROUND_BY_ID.get('aurora')!
      paintFill(ctx, preset.fill, W, H)
      if (preset.extra) paintFill(ctx, preset.extra, W, H)
    }
    this.bgCache = { key, canvas: c }
    return c
  }

  private smooth(src: OffscreenCanvas, amount: number, face: FaceBox | null, W: number, H: number): OffscreenCanvas {
    const [cc, cctx] = this.comp
    if (src !== cc) {
      fit(cc, W, H)
      cctx.drawImage(src, 0, 0)
    }
    cctx.save()
    if (face) {
      // Só no rosto (elipse um pouco maior que a caixa detectada).
      cctx.beginPath()
      cctx.ellipse(face.x + face.w / 2, face.y + face.h * 0.45, face.w * 0.75, face.h * 0.85, 0, 0, Math.PI * 2)
      cctx.clip()
    }
    cctx.globalAlpha = clamp(amount, 0, 1) * 0.6
    cctx.filter = `blur(${Math.max(1.5, H / 260)}px)`
    cctx.drawImage(src === cc ? cc : src, 0, 0)
    cctx.restore()
    cctx.filter = 'none'
    cctx.globalAlpha = 1
    return cc
  }

  /** Estatísticas para o aprimoramento automático (exposição no rosto, balanço de branco, níveis). */
  private measure(src: OffscreenCanvas, face: FaceBox | null, lowLight = false, screenLight = false): void {
    const [s, sctx] = this.small
    const sw = 64
    const shh = Math.max(16, Math.round((64 * src.height) / src.width))
    fit(s, sw, shh)
    sctx.drawImage(src, 0, 0, sw, shh)
    const d = sctx.getImageData(0, 0, sw, shh).data
    const hist = new Uint32Array(256)
    let rs = 0
    let gs = 0
    let bs = 0
    let n = 0
    for (let i = 0; i < d.length; i += 4) {
      const l = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2])
      hist[l]++
      if (l > 30 && l < 225) {
        rs += d[i]
        gs += d[i + 1]
        bs += d[i + 2]
        n++
      }
    }
    const total = d.length / 4
    const pct = (p: number): number => {
      let acc = 0
      for (let i = 0; i < 256; i++) {
        acc += hist[i]
        if (acc >= total * p) return i / 255
      }
      return 1
    }
    const black = clamp(pct(0.01), 0, 0.12) * 0.8
    const white = clamp(pct(0.99), 0.7, 1) + (1 - clamp(pct(0.99), 0.7, 1)) * 0.2

    // Luminância de referência: o rosto, se houver.
    let ref = 0
    let refN = 0
    const fx0 = face ? Math.floor((face.x / src.width) * sw) : 0
    const fx1 = face ? Math.ceil(((face.x + face.w) / src.width) * sw) : sw
    const fy0 = face ? Math.floor((face.y / src.height) * shh) : 0
    const fy1 = face ? Math.ceil(((face.y + face.h) / src.height) * shh) : shh
    for (let y = clamp(fy0, 0, shh - 1); y < clamp(fy1, 1, shh); y++) {
      for (let x = clamp(fx0, 0, sw - 1); x < clamp(fx1, 1, sw); x++) {
        const i = (y * sw + x) * 4
        ref += (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255
        refN++
      }
    }
    const lum = refN ? ref / refN : 0.5
    const norm = clamp((lum - black) / Math.max(0.05, white - black), 0.02, 0.98)
    const target = (face ? 0.56 : 0.5) + (lowLight ? 0.06 : 0)
    // Com a luz da tela ligada, a exposição do rosto já é cuidada por ela (as duas brigariam).
    const gamma = screenLight ? 1 : clamp(Math.log(target) / Math.log(norm), 0.55, 1.5)

    // Balanço de branco (mundo cinza), com força moderada.
    let r = 1
    let g = 1
    let b = 1
    if (n > 20) {
      const mr = rs / n
      const mg = gs / n
      const mb = bs / n
      const gray = (mr + mg + mb) / 3
      r = clamp(1 + (gray / mr - 1) * 0.6, 0.85, 1.2)
      g = clamp(1 + (gray / mg - 1) * 0.6, 0.85, 1.2)
      b = clamp(1 + (gray / mb - 1) * 0.6, 0.85, 1.2)
    }
    const k = 0.2
    this.auto = {
      r: ema(this.auto.r, r, k),
      g: ema(this.auto.g, g, k),
      b: ema(this.auto.b, b, k),
      black: ema(this.auto.black, black, k),
      white: ema(this.auto.white, white, k),
      gamma: ema(this.auto.gamma, gamma, k)
    }
  }

  private runGl(src: OffscreenCanvas, p: Parameters<GlPass['run']>[1]): OffscreenCanvas | null {
    if (this.glFailed) return null
    try {
      this.gl ??= new GlPass()
      return this.gl.run(src, p)
    } catch (e) {
      console.warn('[camera-fx] WebGL indisponível:', e)
      this.glFailed = true
      return null
    }
  }

  private noise(): OffscreenCanvas {
    if (this.grain) return this.grain
    const [c, ctx] = canvas2d(256, 256)
    const img = ctx.createImageData(256, 256)
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 128 + (Math.random() - 0.5) * 255
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v
      img.data[i + 3] = 255
    }
    ctx.putImageData(img, 0, 0)
    this.grain = c
    return c
  }
}
