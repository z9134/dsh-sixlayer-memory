/**
 * final-asr.js —— 终稿识别（SenseVoice，整段重解）。
 *
 * 双通道里的"准的那一遍"：
 *   边说边出字 → 跑小的流式模型（快，允许不完美）
 *   松手之后   → 用这个整段重解一遍，拿最终文本（慢 200–400ms，但准，还自带粤语）
 *
 * 模型不随包发布，找不到就静默退回流式结果——终稿是增强，不是依赖。
 *
 * @module memory/final-asr
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require_ = createRequire(fileURLToPath(import.meta.url))
export const MODEL_DIR_NAME = 'sensevoice'
export const MODEL_FILE = 'model.int8.onnx'
export const TOKENS_FILE = 'tokens.txt'
/** 模型完整大小约 228MB；小于这个数说明下载被截断（截断的模型加载会报 protobuf 错）。 */
export const MODEL_MIN_BYTES = 200 * 1024 * 1024

function homes(env = process.env) {
  const out = []
  if (env.DSH_HOME) out.push(env.DSH_HOME)
  if (env.USERPROFILE) out.push(path.join(env.USERPROFILE, '.dsh'))
  if (env.HOME) out.push(path.join(env.HOME, '.dsh'))
  // 只有真的在跑（没传自定义 env）时才兜底到 homedir，方便测试注入干净的 env
  if (env === process.env) {
    try {
      out.push(path.join(os.homedir(), '.dsh'))
    } catch {
      /* 忽略 */
    }
  }
  return [...new Set(out.filter(Boolean))]
}

/** 找 SenseVoice 模型目录；找不到返回 ''。 */
export function resolveFinalModel({ dataDir = '', env = process.env } = {}) {
  const candidates = []
  for (const home of homes(env)) candidates.push(path.join(home, 'memory-core', 'models', MODEL_DIR_NAME))
  if (dataDir) candidates.push(path.join(dataDir, 'models', MODEL_DIR_NAME))
  for (const dir of candidates) {
    try {
      const model = path.join(dir, MODEL_FILE)
      const tokens = path.join(dir, TOKENS_FILE)
      if (fs.existsSync(model) && fs.existsSync(tokens)) {
        // 大小校验：截断的模型会让加载抛 protobuf 错误，不如提前判断
        if (fs.statSync(model).size >= MODEL_MIN_BYTES) return dir
      }
    } catch {
      /* 换下一个 */
    }
  }
  return ''
}

/** 懒加载 sherpa 运行时（和流式共用一份）。 */
function loadSherpa(env = process.env) {
  const dirs = [env.MEMORY_SHERPA_PATH]
  for (const home of homes(env)) dirs.push(path.join(home, 'memory-core', 'runtime', 'node_modules', 'sherpa-onnx-node'))
  for (const dir of dirs.filter(Boolean)) {
    try {
      return require_(dir)
    } catch {
      /* 换下一个 */
    }
  }
  return null
}

/** 整段解码器：创建一次，复用。 */
export class FinalRecognizer {
  constructor({ modelDir = '', sherpa = null, numThreads = 2, language = 'auto', logger = () => {} } = {}) {
    this.modelDir = modelDir
    this.sherpa = sherpa
    this.numThreads = numThreads
    this.language = language
    this.log = logger
    this.recognizer = null
    this.ready = false
    this.lastError = ''
  }

  get available() {
    return Boolean(this.sherpa && this.modelDir)
  }

  _ensure() {
    if (this.recognizer) return this.recognizer
    const p = (f) => path.join(this.modelDir, f)
    this.recognizer = new this.sherpa.OfflineRecognizer({
      featConfig: { sampleRate: 16000, featureDim: 80 },
      modelConfig: {
        senseVoice: {
          model: p(MODEL_FILE),
          language: this.language,
          useInverseTextNormalization: 1,
        },
        tokens: p(TOKENS_FILE),
        numThreads: this.numThreads,
        provider: 'cpu',
        debug: 0,
      },
    })
    this.ready = true
    return this.recognizer
  }

  /**
   * 解一段 wav。
   * @returns {Promise<{ok:boolean, text?:string, lang?:string, ms?:number, reason?:string}>}
   */
  async decodeFile(wavPath) {
    if (!this.available) return { ok: false, reason: '没有 SenseVoice 模型' }
    if (!wavPath || !fs.existsSync(wavPath)) return { ok: false, reason: '音频不存在' }
    const t0 = Date.now()
    try {
      const rec = this._ensure()
      const wave = this.sherpa.readWave(wavPath)
      const stream = rec.createStream()
      stream.acceptWaveform({ samples: wave.samples, sampleRate: wave.sampleRate })
      rec.decode(stream)
      const result = rec.getResult(stream)
      const ms = Date.now() - t0
      const text = String(result?.text ?? '').trim()
      if (!text) return { ok: false, reason: '没有识别出内容', ms }
      return { ok: true, text, lang: result?.lang ?? '', ms }
    } catch (error) {
      this.lastError = error?.message ?? String(error)
      this.log('final: 解码失败 ' + this.lastError)
      return { ok: false, reason: this.lastError, ms: Date.now() - t0 }
    }
  }

  status() {
    return {
      available: this.available,
      loaded: this.ready,
      modelDir: this.modelDir,
      language: this.language,
      error: this.lastError,
    }
  }
}

/** 一步到位：找到模型 → 建解码器（拿不到就返回 null）。 */
export function createFinalRecognizer({ dataDir = '', env = process.env, logger = () => {} } = {}) {
  const modelDir = resolveFinalModel({ dataDir, env })
  if (!modelDir) return null
  const sherpa = loadSherpa(env)
  if (!sherpa) return null
  return new FinalRecognizer({ modelDir, sherpa, logger })
}
