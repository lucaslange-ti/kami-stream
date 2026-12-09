// Prepara os arquivos de IA da câmera (MediaPipe, Apache-2.0) em resources/mediapipe:
//  - wasm/: runtime copiado de node_modules/@mediapipe/tasks-vision
//  - models/: segmentação de pessoa (fundo) e detector de rosto (aprimoramento/enquadramento)
//    e pontos do rosto (maquiagem)
// Os modelos são baixados uma vez só (ficam fora do git; vão no instalador).
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'resources', 'mediapipe')
const wasmSrc = join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm')
const MODELS = {
  'selfie_segmenter.tflite':
    'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',
  'blaze_face_short_range.tflite':
    'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/latest/blaze_face_short_range.tflite',
  'face_landmarker.task':
    'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task'
}

mkdirSync(join(out, 'wasm'), { recursive: true })
mkdirSync(join(out, 'models'), { recursive: true })
// Só a variante clássica (a "module" não é usada pelo app).
for (const f of readdirSync(wasmSrc).filter((f) => f.startsWith('vision_wasm_internal.'))) {
  copyFileSync(join(wasmSrc, f), join(out, 'wasm', f))
}

for (const [name, url] of Object.entries(MODELS)) {
  const dest = join(out, 'models', name)
  if (existsSync(dest)) continue
  const res = await fetch(url)
  if (!res.ok) throw new Error(`falha ao baixar ${name}: ${res.status}`)
  writeFileSync(dest, Buffer.from(await res.arrayBuffer()))
  console.log('baixado', name)
}
console.log('mediapipe pronto em resources/mediapipe')
