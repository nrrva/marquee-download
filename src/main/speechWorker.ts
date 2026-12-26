// Runs in a process of its own: the speech models are heavy, and a crash in one
// can't take Marquee down with it.
import { closeSync, openSync, readSync, statSync } from 'node:fs'
import { join } from 'node:path'
import sherpa from 'sherpa-onnx-node'

export type Job =
  | { id: number; kind: 'speak'; folder: string; engine: 'piper' | 'kokoro'; text: string; voice: number; speed: number }
  | { id: number; kind: 'check'; vad: string }
  | { id: number; kind: 'listen'; folder: string; engine: 'ctc' | 'transducer'; vad: string; file: string }
export type Reply = { id: number; progress?: number; error?: string; words?: { text: string; start: number; end: number }[]; samples?: Float32Array; rate?: number }

const threads = Math.max(2, Math.min(6, Math.floor(require('node:os').cpus().length / 2)))
const loaded = new Map<string, any>()
function load<T>(key: string, make: () => T): T {
  if (!loaded.has(key)) loaded.set(key, make())
  return loaded.get(key) as T
}

function speak(job: Extract<Job, { kind: 'speak' }>): Reply {
  const at = (name: string) => join(job.folder, name)
  const tts = load(job.folder, () => new sherpa.OfflineTts({
    model: {
      ...(job.engine === 'piper'
        ? { vits: { model: at('en_US-libritts_r-medium.onnx'), tokens: at('tokens.txt'), dataDir: at('espeak-ng-data') } }
        : { kokoro: { model: at('model.int8.onnx'), voices: at('voices.bin'), tokens: at('tokens.txt'), dataDir: at('espeak-ng-data') } }),
      numThreads: threads, provider: 'cpu', debug: 0
    }, maxNumSentences: 1
  }))
  const sound = tts.generate({ text: job.text, sid: job.voice, speed: job.speed, enableExternalBuffer: false })
  return { id: job.id, samples: sound.samples, rate: sound.sampleRate }
}

const RATE = 16000

/** `file` holds raw 16 kHz mono float samples. */
function listen(job: Extract<Job, { kind: 'listen' }>, report: (progress: number) => void): Reply {
  const at = (name: string) => join(job.folder, name)
  const ear = load(job.folder, () => new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: {
      ...(job.engine === 'ctc' ? { nemoCtc: { model: at('model.int8.onnx') } }
        : { transducer: { encoder: at('encoder.int8.onnx'), decoder: at('decoder.int8.onnx'), joiner: at('joiner.int8.onnx') }, modelType: 'nemo_transducer' }),
      tokens: at('tokens.txt'), numThreads: threads, provider: 'cpu', debug: 0
    }
  }))
  const vad = new sherpa.Vad({ sileroVad: { model: job.vad, threshold: 0.4, minSpeechDuration: 0.2, minSilenceDuration: 0.35, maxSpeechDuration: 18, windowSize: 512 }, sampleRate: RATE, numThreads: 1, provider: 'cpu', debug: 0 }, 60)
  const words: NonNullable<Reply['words']> = []
  const drain = () => {
    while (!vad.isEmpty()) {
      const { samples, start } = vad.front(false)
      vad.pop()
      const stream = ear.createStream()
      stream.acceptWaveform({ sampleRate: RATE, samples })
      ear.decode(stream)
      const { tokens, timestamps } = ear.getResult(stream) as { tokens: string[]; timestamps: number[] }
      const from = start / RATE
      const until = from + samples.length / RATE
      let fresh = true
      tokens.forEach((token, i) => {
        const time = from + (timestamps[i] ?? 0)
        const begins = fresh || /^[ ▁]/.test(token)
        const text = token.replace(/^[ ▁]+/, '')
        fresh = false
        if (begins && text) {
          const last = words.at(-1)
          if (last && last.end > time) last.end = time
          words.push({ text, start: time, end: Math.min(until, time + 0.6) })
        } else if (begins) fresh = true
        else if (words.length) { words.at(-1)!.text += text; words.at(-1)!.end = Math.min(until, time + 0.3) }
      })
    }
  }
  const total = statSync(job.file).size
  const handle = openSync(job.file, 'r')
  try {
    const chunk = Buffer.alloc(512 * 4 * 64)
    let done = 0
    for (;;) {
      const read = readSync(handle, chunk, 0, chunk.length, done)
      if (!read) break
      done += read
      const data = new Float32Array(chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + (read - (read % 4))))
      for (let i = 0; i + 512 <= data.length; i += 512) vad.acceptWaveform(data.slice(i, i + 512))
      drain()
      report(done / total)
    }
    vad.flush()
    drain()
  } finally {
    closeSync(handle)
  }
  return { id: job.id, words }
}

process.parentPort.on('message', ({ data }: { data: Job }) => {
  const send = (reply: Reply) => process.parentPort.postMessage(reply)
  try {
    let last = 0
    if (data.kind === 'check') {
      // Loading a model proves that the speech engine works on this PC.
      new sherpa.Vad({ sileroVad: { model: data.vad, threshold: 0.4, windowSize: 512 }, sampleRate: RATE, numThreads: 1, provider: 'cpu', debug: 0 }, 5).acceptWaveform(new Float32Array(512))
      return send({ id: data.id })
    }
    send(data.kind === 'speak' ? speak(data) : listen(data, (progress) => {
      if (Date.now() - last < 250) return
      last = Date.now()
      send({ id: data.id, progress })
    }))
  } catch (error) {
    send({ id: data.id, error: error instanceof Error ? error.message : String(error) })
  }
})
