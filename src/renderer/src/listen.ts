import './api.ts'
import { AutoModelForImageClassification, env, pipeline, Tensor, type PreTrainedModel } from '@huggingface/transformers'
import ortMjs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import { encodeWav } from '../../shared/wav'

// Load the ONNX runtime from the app itself: by default it comes from a CDN through a blob: import, which fails in WebView2.
env.useWasmCache = false
env.backends.onnx.wasm!.wasmPaths = { mjs: new URL(ortMjs, location.href).href, wasm: new URL(ortWasm, location.href).href }

const RATE = 16000 // Whisper's native rate
const CHUNK_MS = 8000
const MAX_SAMPLES = RATE * 30

type Asr = (audio: Float32Array) => Promise<{ text: string } | { text: string }[]>

let streams: MediaStream[] = []
let ctx: AudioContext | undefined
let timer: ReturnType<typeof setInterval> | undefined
let chunks: Float32Array[] = []
let size = 0
let busy = false
let gen = 0 // bumped by stop() so a start still awaiting permissions knows it was cancelled
let asr: Promise<Asr> | undefined
let asrModel = ''

const status = (msg: string): void => window.api.send('listen:status', msg)

function loadAsr(model: string): Promise<Asr> {
  if (asr && asrModel === model) return asr
  asrModel = model
  const progress_callback = (p: { status: string; file?: string; progress?: number }): void => {
    if (p.status === 'progress' && p.progress !== undefined) status(`Downloading ${p.file}: ${Math.round(p.progress)}%`)
  }
  const load = (device: 'webgpu' | 'wasm'): Promise<Asr> =>
    pipeline('automatic-speech-recognition', model, { device, progress_callback }) as unknown as Promise<Asr>
  asr = ('gpu' in navigator ? load('webgpu') : Promise.reject(new Error('no WebGPU'))).catch(() => load('wasm'))
  asr.catch(() => (asr = undefined)) // let the next chunk retry a failed download
  return asr
}

async function flush(local: boolean, model: string): Promise<void> {
  if (busy || !size) return
  busy = true
  const samples = new Float32Array(size)
  let o = 0
  for (const c of chunks) {
    samples.set(c, o)
    o += c.length
  }
  chunks = []
  size = 0
  try {
    let sum = 0
    for (const s of samples) sum += s * s
    if (Math.sqrt(sum / samples.length) < 0.01) return // silence makes Whisper hallucinate
    let text: string
    if (local) {
      const out = await (await loadAsr(model))(samples)
      text = (Array.isArray(out) ? out.map((r) => r.text).join(' ') : out.text).trim()
    } else {
      text = ((await window.api.invoke<string>('listen:audio', encodeWav(samples, RATE))) ?? '').trim()
    }
    if (text) window.api.send('listen:text', text)
  } catch (e) {
    status(`Error transcribing audio: ${e instanceof Error ? e.message : e}`)
  } finally {
    busy = false
  }
}

function stop(): void {
  gen++
  clearInterval(timer)
  for (const s of streams) for (const t of s.getTracks()) t.stop()
  streams = []
  void ctx?.close()
  ctx = undefined
  chunks = []
  size = 0
}

window.api.on('listen:start', async (o: { mic: boolean; system: boolean; local: boolean; model: string }) => {
  stop()
  const me = gen
  const got: MediaStream[] = []
  let note = '' // why system audio is missing, shown with the final status
  try {
    if (o.mic) got.push(await navigator.mediaDevices.getUserMedia({ audio: true }))
    if (o.system) {
      // WebView2 has no silent loopback: getDisplayMedia shows a picker the user may cancel. Fall back to the mic.
      try {
        const s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
        for (const t of s.getVideoTracks()) t.stop()
        if (s.getAudioTracks().length) got.push(s)
        else note = ' - system audio not shared (tick "Share audio" in the picker), microphone only'
      } catch (e) {
        note = ` - system audio unavailable (${e instanceof Error ? e.message : e}), microphone only`
      }
    }
    if (me !== gen) throw new Error('cancelled')
    streams = got
    if (!streams.some((s) => s.getAudioTracks().length)) throw new Error('no audio source available')
    ctx = new AudioContext({ sampleRate: RATE })
    // shortcut: ScriptProcessor is deprecated, move to AudioWorklet if it glitches
    const proc = ctx.createScriptProcessor(4096, 1, 1)
    proc.onaudioprocess = (e) => {
      const c = new Float32Array(e.inputBuffer.getChannelData(0))
      chunks.push(c)
      size += c.length
      while (size > MAX_SAMPLES) size -= chunks.shift()!.length // keep the newest 30 s while busy
    }
    // all sources sum into the processor's mono input
    for (const s of streams) if (s.getAudioTracks().length) ctx.createMediaStreamSource(s).connect(proc)
    proc.connect(ctx.destination) // a ScriptProcessor only runs while connected
    timer = setInterval(() => void flush(o.local, o.model), CHUNK_MS)
    status((o.local ? 'Listening (local Whisper)' : 'Listening') + note)
    if (o.local) loadAsr(o.model).catch((e) => status(`Error loading Whisper: ${e instanceof Error ? e.message : e}`))
  } catch (e) {
    for (const st of got) for (const t of st.getTracks()) t.stop()
    if (me !== gen) return // stopped while starting: not an error
    stop()
    status(`Error starting capture: ${e instanceof Error ? e.message : e}${note}`)
  }
})

window.api.on('listen:stop', stop)

// ---- AI-image detector ("AI-made?"). Lives here because this hidden window already hosts transformers.js.
const SIDE = 384
const MEAN = [0.48145466, 0.4578275, 0.40821073]
const STD = [0.26862954, 0.26130258, 0.27577711]
let detector: Promise<PreTrainedModel> | undefined

/** Chance (0-1) that a 384x384 picture was AI-generated. */
async function aiScore(url: string): Promise<number> {
  detector ??= AutoModelForImageClassification.from_pretrained('buildborderless/CommunityForensics-DeepfakeDet-ViT', {
    revision: 'ac6ee457bea904a373065754107451793b56db00', // pinned: earlier uploads had the wrong weights
    dtype: 'int8',
    device: 'wasm'
  })
  detector.catch(() => (detector = undefined)) // let the next check retry a failed download
  const model = await detector
  const bitmap = await createImageBitmap(await (await fetch(url)).blob())
  const ctx = new OffscreenCanvas(SIDE, SIDE).getContext('2d')!
  ctx.drawImage(bitmap, 0, 0)
  const { data } = ctx.getImageData(0, 0, SIDE, SIDE)
  const n = SIDE * SIDE
  const x = new Float32Array(3 * n)
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) x[c * n + i] = (data[i * 4 + c] / 255 - MEAN[c]) / STD[c]
  const { logits } = await model({ pixel_values: new Tensor('float32', x, [1, 3, SIDE, SIDE]) })
  return 1 / (1 + Math.exp(-logits.data[0]))
}

window.api.on('detect:run', (url: string) => {
  aiScore(url).then(
    (score) => window.api.send('detect:done', score),
    (e) => {
      console.error('AI detector failed', e)
      window.api.send('detect:done', null)
    }
  )
})
