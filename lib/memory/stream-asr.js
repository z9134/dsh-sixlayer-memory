/**
 * stream-asr.js —— 流式语音识别：边说边出字。
 *
 * 和 asr.js 的区别：
 *   asr.js     说完 → 整段上传 DeepSeek → 一次性返回（接口不支持流式）
 *   stream-asr 边说 → 每 100ms 一块喂本地模型 → 增量解码 → 文字一段段长出来
 *
 * 引擎是 sherpa-onnx（离线、CPU、零网络），模型放在 `$DSH_HOME/memory-core/models/`，
 * npm 依赖装在 `$DSH_HOME/memory-core/runtime/`（不随插件包发布，避免 100MB+ 塞进 npm）。
 *
 * 全部失败都只是"流式不可用"，退回整段识别，绝不影响记忆主流程。
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { listAudioDevices } from './asr.js'

const require_ = createRequire(fileURLToPath(import.meta.url))

export const DEFAULT_MODEL = 'streaming-zh-14M'

/** 所有可能的 $DSH_HOME 候选（宿主进程的环境变量不一定齐）。 */
export function dshHomeCandidates({ env = process.env } = {}) {
  const list = []
  if (env.DSH_HOME) list.push(env.DSH_HOME)
  if (env.USERPROFILE) list.push(path.join(env.USERPROFILE, '.dsh'))
  if (env.HOME) list.push(path.join(env.HOME, '.dsh'))
  try {
    const os = require_('node:os')
    list.push(path.join(os.homedir(), '.dsh'))
  } catch {
    /* 忽略 */
  }
  return [...new Set(list.filter(Boolean))]
}

/** 找模型目录：配置 > 各 $DSH_HOME 候选。返回 {dir, tried} 便于诊断。 */
export function resolveModelDirDetailed({ name = DEFAULT_MODEL, dataDir = '', env = process.env } = {}) {
  // 注意：调用方常传空串（配置没写），空串不能当"用户指定了空名字"，要回落到默认模型。
  const modelName = (typeof name === 'string' && name.trim()) || DEFAULT_MODEL
  const tried = []
  const candidates = []
  if (path.isAbsolute(modelName)) candidates.push(modelName)
  for (const home of dshHomeCandidates({ env })) candidates.push(path.join(home, 'memory-core', 'models', modelName))
  if (dataDir) candidates.push(path.join(dataDir, 'models', modelName))
  for (const dir of candidates) {
    tried.push(dir)
    if (fs.existsSync(path.join(dir, 'tokens.txt')) && fs.existsSync(path.join(dir, 'encoder-epoch-99-avg-1.onnx'))) {
      return { dir, tried }
    }
  }
  return { dir: '', tried }
}

export function resolveModelDir(opts = {}) {
  return resolveModelDirDetailed(opts).dir
}

/** 按绝对路径加载 native 模块（不在插件包依赖里）。返回 {sherpa, tried}。 */
export function loadSherpaDetailed({ runtimeDir = '', dataDir = '', env = process.env } = {}) {
  const tried = []
  const dirs = [env.MEMORY_SHERPA_PATH, runtimeDir]
  for (const home of dshHomeCandidates({ env })) dirs.push(path.join(home, 'memory-core', 'runtime', 'node_modules', 'sherpa-onnx-node'))
  if (dataDir) dirs.push(path.join(dataDir, 'runtime', 'node_modules', 'sherpa-onnx-node'))
  for (const dir of dirs.filter(Boolean)) {
    tried.push(dir)
    try {
      require_.resolve(dir)
      return { sherpa: require_(dir), tried }
    } catch {
      /* 换下一个 */
    }
  }
  return { sherpa: null, tried }
}

export function loadSherpa(opts = {}) {
  return loadSherpaDetailed(opts).sherpa
}

/**
 * 流式字幕条：一个置顶的小窗，实时显示"正在说的字"。
 * 返回句柄，stopOverlay 时关掉；窗口自己也会在字幕文件消失时退出。
 */
export function startOverlay({ file, title = '正在听…', logger = null } = {}) {
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'overlay.ps1')
  if (!fs.existsSync(script)) return null
  try {
    fs.writeFileSync(file, '', 'utf8')
    const child = spawn('powershell.exe', ['-STA', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Path', file, '-Title', title], {
      windowsHide: true,
      stdio: 'ignore',
    })
    child.on('error', (error) => logger?.(`字幕条启动失败：${error.message}`))
    return child
  } catch (error) {
    logger?.(`字幕条启动失败：${error.message}`)
    return null
  }
}

export function stopOverlay(child, file) {
  try {
    if (file) fs.rmSync(file, { force: true })
  } catch {
    /* 忽略 */
  }
  try {
    child?.kill()
  } catch {
    /* 忽略 */
  }
}

/** 把当前识别文本写进字幕文件（窗口每 120ms 读一次）。 */
export function writeOverlayText(file, text) {
  try {
    fs.writeFileSync(file, String(text ?? ''), 'utf8')
  } catch {
    /* 忽略 */
  }
}
export class StreamRecognizer {
  constructor({ modelDir = '', sherpa = null, ffmpegPath = 'ffmpeg.exe', device = '', logger = null, onPartial = null, wavDir = '' } = {}) {
    this.modelDir = modelDir
    this.sherpa = sherpa
    this.ffmpegPath = ffmpegPath
    this.wavDir = wavDir
    this.device = device
    this.log = logger ?? (() => {})
    this.onPartial = onPartial
    this.child = null
    this.stream = null
    this.recognizer = null
    this.text = ''
    this.startedAt = 0
  }

  get running() {
    return Boolean(this.child)
  }

  get available() {
    return Boolean(this.sherpa && this.modelDir)
  }

  /** 懒创建识别器（第一次用才加载模型，约 0.3-1 秒）。 */
  _ensureRecognizer() {
    if (this.recognizer) return this.recognizer
    const p = (f) => path.join(this.modelDir, f)
    this.recognizer = new this.sherpa.OnlineRecognizer({
      featConfig: { sampleRate: 16000, featureDim: 80 },
      modelConfig: {
        transducer: {
          encoder: p('encoder-epoch-99-avg-1.onnx'),
          decoder: p('decoder-epoch-99-avg-1.onnx'),
          joiner: p('joiner-epoch-99-avg-1.onnx'),
        },
        tokens: p('tokens.txt'),
        numThreads: 2,
        provider: 'cpu',
        debug: 0,
      },
      decodingMethod: 'greedy_search',
    })
    return this.recognizer
  }

  /** @returns {Promise<{ok:boolean, reason?:string}>} */
  async start() {
    if (this.child) return { ok: false, reason: '已经在流式识别' }
    if (!this.available) return { ok: false, reason: '流式模型或 sherpa 运行时没装' }
    try {
      this._ensureRecognizer()
    } catch (error) {
      return { ok: false, reason: `模型加载失败：${error?.message ?? error}` }
    }
    this.stream = this.recognizer.createStream()
    this.text = ''
    this.startedAt = Date.now()
    this.lastError = ''
    // 双通道：同一路音频同时吐给 stdout（流式解码）和 wav 文件（松手后用大模型重解）
    this.wavFile = this.wavDir ? path.join(this.wavDir, `voice-${Date.now()}.wav`) : ''

    // 设备名不能空着：`-i audio=` 会让 ffmpeg 报 "Malformed dshow input string" 然后立刻退出，
    // 表现就是"字幕条出来了但一个字都没有"。
    let dev = this.device
    if (!dev) {
      const devices = await listAudioDevices({ ffmpegPath: this.ffmpegPath })
      dev = devices[0] ?? ''
      if (!dev) return { ok: false, reason: '没有找到麦克风设备' }
      this.device = dev
    }

    const args = ['-hide_banner', '-loglevel', 'error', '-f', 'dshow', '-i', `audio=${dev}`, '-ac', '1', '-ar', '16000', '-f', 's16le', '-']
    if (this.wavFile) args.push('-f', 'wav', '-y', this.wavFile)
    let child
    try {
      child = spawn(this.ffmpegPath, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (error) {
      return { ok: false, reason: error.message }
    }
    this.child = child

    let carry = Buffer.alloc(0)
    child.stdout.on('data', (chunk) => {
      carry = Buffer.concat([carry, chunk])
      const FRAME = 3200 // 100ms of s16le @16k
      while (carry.length >= FRAME) {
        const buf = carry.subarray(0, FRAME)
        carry = carry.subarray(FRAME)
        this._feed(buf)
      }
    })
    child.stderr.on('data', (c) => {
      const msg = String(c).trim().slice(0, 160)
      if (msg) this.lastError = msg
      this.log(msg)
    })
    child.on('exit', (code) => {
      if (this.child === child) this.child = null
      if (code && !this.lastError) this.lastError = `麦克风采集退出（code=${code}）`
      this.log(`ffmpeg 退出 code=${code}`)
    })
    return { ok: true, device: dev }
  }

  _feed(buf) {
    try {
      const samples = new Float32Array(buf.length / 2)
      for (let i = 0; i < samples.length; i += 1) samples[i] = buf.readInt16LE(i * 2) / 32768
      this.stream.acceptWaveform({ samples, sampleRate: 16000 })
      while (this.recognizer.isReady(this.stream)) this.recognizer.decode(this.stream)
      const text = this.recognizer.getResult(this.stream).text ?? ''
      if (text && text !== this.text) {
        this.text = text
        try {
          this.onPartial?.(text)
        } catch {
          /* 回调失败不影响识别 */
        }
      }
    } catch (error) {
      this.log(`喂音频失败：${error?.message ?? error}`)
    }
  }

  /** 停止并给出最终文本。 @returns {Promise<{ok:boolean, text:string, ms:number, reason?:string}>} */
  async stop() {
    const child = this.child
    if (!child) {
      return { ok: false, text: this.text || '', ms: Date.now() - (this.startedAt || Date.now()), reason: this.lastError || '麦克风没有在采集（ffmpeg 已退出）' }
    }
    this.child = null
    const ms = Date.now() - this.startedAt
    await new Promise((resolve) => {
      const done = () => resolve()
      child.once('exit', done)
      try {
        child.stdin.write('q\n')
      } catch {
        /* 忽略 */
      }
      setTimeout(() => {
        try {
          child.kill()
        } catch {
          /* 已退出 */
        }
        resolve()
      }, 800)
    })
    try {
      this.stream.inputFinished()
      while (this.recognizer.isReady(this.stream)) this.recognizer.decode(this.stream)
      const tail = this.recognizer.getResult(this.stream).text
      if (tail) this.text = tail
    } catch (error) {
      this.log(`收尾失败：${error?.message ?? error}`)
    }
    return { ok: Boolean(this.text), text: this.text, ms, wavFile: this.wavFile }
  }
}
