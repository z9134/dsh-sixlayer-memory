/**
 * asr.js —— 按热键说话 → 录音 → DeepSeek 语音识别 → 文字。
 *
 * 链路：ffmpeg(dshow) 录一段 WAV → POST https://api.deepseek.com/v1/tools/asr → text
 *
 * 设计取舍：
 *  - 录音用 ffmpeg（系统自带没有，但 DSH 桌面版塞了一份在 ~/.dsh/tools/ffmpeg/bin），零新依赖；
 *  - 只做"一段一段"的识别，不做流式——接口本身就不支持流式，假装流式只会更难用；
 *  - 识别失败绝不吞掉录音：WAV 留在磁盘上，下次还能重试或人工听。
 *
 * 保底（B）：配置 `asr.localCommand` 指向任意本地识别程序（sherpa-onnx / whisper.cpp 都行），
 * 约定"给一个 wav 路径，stdout 输出文本"。云端不通时自动走它。
 *
 * @module memory/asr
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const DEFAULT_BASE_URL = 'https://api.deepseek.com'
export const MAX_SECONDS = 120
export const MAX_BYTES = 8 * 1024 * 1024

/** 找一个可用的 ffmpeg（和 see-now 一样的顺序）。 */
export function resolveFfmpeg(env = process.env) {
  const explicit = env.DSH_FFMPEG_PATH || env.FFMPEG_PATH
  if (explicit && fs.existsSync(explicit)) return explicit
  const home = env.DSH_HOME || path.join(env.USERPROFILE || env.HOME || os.homedir(), '.dsh')
  for (const candidate of [path.join(home, 'tools', 'ffmpeg', 'bin', 'ffmpeg.exe'), path.join(home, 'bin', 'ffmpeg.exe')]) {
    if (fs.existsSync(candidate)) return candidate
  }
  return 'ffmpeg.exe'
}

/**
 * 读 DeepSeek key：显式配置 > 环境变量 > ~/.dsh/.credentials.yaml 的 refs。
 * 只读 `refs` 段的明文键，不碰加密记录。
 * @returns {{key:string, source:string}}
 */
export function loadDeepSeekKey({ dataDir = '', config = {}, env = process.env } = {}) {
  if (config.apiKey) return { key: String(config.apiKey), source: 'config' }
  if (env.DEEPSEEK_API_KEY) return { key: String(env.DEEPSEEK_API_KEY), source: 'env' }
  const home = env.DSH_HOME || path.join(env.USERPROFILE || env.HOME || os.homedir(), '.dsh')
  const file = path.join(home, '.credentials.yaml')
  try {
    const raw = fs.readFileSync(file, 'utf8')
    const m = /DEEPSEEK_API_KEY:\s*(\S+)/.exec(raw)
    if (m && m[1]) return { key: m[1].replace(/^["']|["']$/g, ''), source: 'credentials' }
  } catch {
    /* 读不到就算了 */
  }
  return { key: '', source: 'none' }
}

/**
 * 列音频输入设备（ffmpeg -list_devices 的输出解析）。
 * @returns {string[]} 设备友好名，按出现顺序
 */
export function parseAudioDevices(output) {
  const names = []
  for (const line of String(output ?? '').split(/\r?\n/)) {
    const m = /"([^"]+)"\s*\(audio\)\s*$/.exec(line.trim())
    if (m) names.push(m[1])
  }
  return names
}

export function listAudioDevices({ ffmpegPath = resolveFfmpeg(), timeoutMs = 8000 } = {}) {
  return new Promise((resolve) => {
    let out = ''
    let child
    try {
      child = spawn(ffmpegPath, ['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy'], {
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe'],
      })
    } catch {
      resolve([])
      return
    }
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* 忽略 */
      }
      resolve(parseAudioDevices(out))
    }, timeoutMs)
    child.stderr.on('data', (c) => {
      out += c.toString('utf8')
    })
    child.on('error', () => {
      clearTimeout(timer)
      resolve([])
    })
    child.on('exit', () => {
      clearTimeout(timer)
      resolve(parseAudioDevices(out))
    })
  })
}

/**
 * 录音器：一台机器同时只该有一个。start/stop 成对使用。
 */
export class VoiceRecorder {
  constructor({ ffmpegPath = resolveFfmpeg(), device = '', outDir = '', maxSeconds = MAX_SECONDS, logger = null } = {}) {
    this.ffmpegPath = ffmpegPath
    this.device = device
    this.outDir = outDir || path.join(os.tmpdir(), 'dsh-memory-voice')
    this.maxSeconds = Math.min(Number(maxSeconds) || MAX_SECONDS, MAX_SECONDS)
    this.log = logger ?? (() => {})
    this.child = null
    this.file = ''
    this.startedAt = 0
  }

  get recording() {
    return Boolean(this.child)
  }

  /** @returns {Promise<{ok:boolean, file?:string, device?:string, reason?:string}>} */
  async start({ device = this.device } = {}) {
    if (this.child) return { ok: false, reason: '已经在录了' }
    let dev = device
    if (!dev) {
      const devices = await listAudioDevices({ ffmpegPath: this.ffmpegPath })
      dev = devices[0] ?? ''
    }
    if (!dev) return { ok: false, reason: '没有找到麦克风设备' }

    fs.mkdirSync(this.outDir, { recursive: true })
    const file = path.join(this.outDir, `voice-${Date.now()}.wav`)
    const args = [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'dshow', '-i', `audio=${dev}`,
      '-ac', '1', '-ar', '16000', '-t', String(this.maxSeconds),
      '-y', file,
    ]
    let child
    try {
      child = spawn(this.ffmpegPath, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] })
    } catch (error) {
      return { ok: false, reason: error.message }
    }
    this.child = child
    this.file = file
    this.device = dev
    this.startedAt = Date.now()
    child.stderr.on('data', (c) => this.log(c.toString('utf8').trim().slice(0, 200)))
    child.on('exit', () => {
      if (this.child === child) this.child = null
    })
    return { ok: true, file, device: dev }
  }

  /** 停止并等文件落盘。 @returns {Promise<{ok:boolean, file?:string, ms?:number, reason?:string}>} */
  async stop() {
    const child = this.child
    if (!child) return { ok: false, reason: '没有在录' }
    this.child = null
    const ms = Date.now() - this.startedAt
    await new Promise((resolve) => {
      const done = () => resolve()
      child.once('exit', done)
      try {
        child.stdin.write('q\n')
      } catch {
        /* 某些平台写不进去 */
      }
      setTimeout(() => {
        try {
          child.kill()
        } catch {
          /* 已经退出 */
        }
        resolve()
      }, 1500)
    })
    // ffmpeg 写 WAV 头需要一点时间
    await new Promise((r) => setTimeout(r, 150))
    if (!fs.existsSync(this.file)) return { ok: false, reason: '录音文件没生成（麦克风被占用？）' }
    const size = fs.statSync(this.file).size
    if (size < 2048) {
      return { ok: false, reason: `录音太短（${size} 字节）`, file: this.file }
    }
    return { ok: true, file: this.file, ms }
  }
}

/**
 * 调 DeepSeek ASR 接口。
 * @returns {Promise<{ok:boolean, text?:string, durationMs?:number, reason?:string}>}
 */
export async function transcribe({ file, apiKey, baseUrl = DEFAULT_BASE_URL, timeoutMs = 60000, fetchImpl = fetch } = {}) {
  if (!apiKey) return { ok: false, reason: '没有 DeepSeek API key（配置 asr.apiKey 或环境变量 DEEPSEEK_API_KEY）' }
  if (!file || !fs.existsSync(file)) return { ok: false, reason: '音频文件不存在' }
  const size = fs.statSync(file).size
  if (size > MAX_BYTES) return { ok: false, reason: `音频超过 8MB（${Math.round(size / 1048576)}MB）` }

  const form = new FormData()
  const buf = fs.readFileSync(file)
  form.append('file', new Blob([buf], { type: 'audio/wav' }), path.basename(file))

  const url = `${String(baseUrl).replace(/\/+$/, '')}/v1/tools/asr`
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.timeout(timeoutMs),
    })
    const body = await res.text()
    let json = null
    try {
      json = JSON.parse(body)
    } catch {
      /* 非 JSON */
    }
    if (!res.ok) {
      const detail = json?.error?.message ?? json?.message ?? body.slice(0, 200)
      return { ok: false, reason: `ASR ${res.status}：${detail}` }
    }
    return { ok: true, text: String(json?.text ?? ''), durationMs: Number(json?.duration_ms ?? 0) }
  } catch (error) {
    return { ok: false, reason: `ASR 请求失败：${error?.message ?? error}` }
  }
}

/** 覆盖文件：和 hotkey.json 放一起。apiKey 故意不落盘。 */
export function asrOverridesPath(dataDir) {
  return path.join(String(dataDir ?? ''), 'meta', 'asr.json')
}

function readAsrOverrides(dataDir) {
  try {
    const raw = fs.readFileSync(asrOverridesPath(dataDir), 'utf8').replace(/^\uFEFF/, '')
    const obj = JSON.parse(raw)
    return obj && typeof obj === 'object' ? obj : {}
  } catch {
    return {}
  }
}

/**
 * 合并三层：cordis 配置 > meta/asr.json > 默认值。
 * 默认**关闭**：录音会占麦克风，不主动开。
 */
export function resolveAsrConfig(config = {}, dataDir = '') {
  const stored = readAsrOverrides(dataDir)
  const pick = (k, fallback) => (config && config[k] !== undefined ? config[k] : stored[k] !== undefined ? stored[k] : fallback)
  return {
    enabled: Boolean(pick('enabled', false)),
    baseUrl: String(pick('baseUrl', DEFAULT_BASE_URL)),
    localCommand: String(pick('localCommand', '')),
    device: String(pick('device', '')),
    autoEnter: Boolean(pick('autoEnter', false)),
    // agent = 直接把文字当消息送进当前会话（不看焦点）；paste = 粘到输入框
    deliver: String(pick('deliver', 'agent')) === 'paste' ? 'paste' : 'agent',
    apiKey: config?.apiKey ? String(config.apiKey) : '',
  }
}

/** 写覆盖文件（工具改配置时用）。apiKey 不进文件。 */
export function saveAsrConfig(dataDir, patch = {}) {
  const next = { ...readAsrOverrides(dataDir) }
  for (const k of ['enabled', 'baseUrl', 'localCommand', 'device', 'autoEnter', 'deliver']) {
    if (patch[k] !== undefined) next[k] = patch[k]
  }
  const file = asrOverridesPath(dataDir)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(next, null, 2), 'utf8')
  return next
}

/**
 * 把命令模板拆成 argv（支持单/双引号）。不经过 shell：参数直接传给子进程，
 * 文件路径里的空格、引号、& | ; 等都不会被解释成 shell 语法（修掉命令注入面）。
 */
export function splitCommand(command) {
  const out = []
  let cur = ''
  let quote = null
  let started = false
  for (const ch of String(command ?? '')) {
    if (quote) {
      if (ch === quote) quote = null
      else cur += ch
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      started = true
    } else if (/\s/.test(ch)) {
      if (cur || started) {
        out.push(cur)
        cur = ''
        started = false
      }
    } else {
      cur += ch
    }
  }
  if (cur || started) out.push(cur)
  return out
}

/** 保底：把 wav 交给本地识别程序，stdout 当前第一行非空文本。 */
export function transcribeLocal({ file, command, timeoutMs = 60000 } = {}) {
  return new Promise((resolve) => {
    if (!command) {
      resolve({ ok: false, reason: '没有配置本地识别命令' })
      return
    }
    let out = ''
    let child
    // 不再用 { shell: true } 拼接命令行：命令模板拆成 argv，{file} 作为独立参数直接传入。
    // 路径里的空格/元字符不会被 shell 解释；也不需要 chcp（子进程按 UTF-8 输出即可，
    // 需要的话在命令里自己带编码参数，或设置 PYTHONIOENCODING=utf-8）。
    const argv = splitCommand(command).map((a) => a.replace(/\{file\}/g, file))
    if (argv.length === 0) {
      resolve({ ok: false, reason: '本地识别命令为空' })
      return
    }
    const [program, ...args] = argv
    const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
    try {
      const isBatch = process.platform === 'win32' && /\.(cmd|bat)$/i.test(program)
      if (isBatch) {
        child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', program, ...args], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      } else {
        child = spawn(program, args, { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      }
    } catch (error) {
      resolve({ ok: false, reason: error.message })
      return
    }
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* 忽略 */
      }
    }, timeoutMs)
    const chunks = []
    child.stdout.on('data', (c) => {
      chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c))
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({ ok: false, reason: error.message })
    })
    child.on('exit', () => {
      clearTimeout(timer)
      // 不用 shell 就没法先 chcp 65001：子进程可能按系统码页（GBK）输出。
      // 先按 UTF-8 严格解码，解不了就退回 GBK —— 两种情况都不再是乱码。
      const raw = Buffer.concat(chunks)
      let decoded
      try {
        decoded = new TextDecoder('utf-8', { fatal: true }).decode(raw)
      } catch {
        try {
          decoded = new TextDecoder('gbk').decode(raw)
        } catch {
          decoded = raw.toString('utf8')
        }
      }
      const text = decoded.split(/\r?\n/).map((s) => s.trim()).find(Boolean) ?? ''
      resolve(text ? { ok: true, text } : { ok: false, reason: '本地识别没有输出' })
    })
  })
}

/**
 * 提示音：录音开始/结束各响一声。没有界面可看时，声音就是"我在听"的反馈。
 *
 * 不用 `[Console]::Beep`：隐藏窗口的 PowerShell 没有控制台，调用直接哑掉（用户实测没声音）。
 * 改用 SoundPlayer 放系统自带的 wav，任何进程都能出声。
 */
export function beep({ freq = 880, ms = 80 } = {}) {
  try {
    // 高音/低音用两个系统 wav 代替，避免依赖 freq（系统 wav 不支持调频，但够区分开始和结束）
    const file = freq >= 700 ? 'Windows Notify.wav' : 'Windows Notify Calendar.wav'
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-Command', `$p = New-Object System.Media.SoundPlayer "$env:SystemRoot\\Media\\${file}"; $p.PlaySync()`],
      { windowsHide: true, stdio: 'ignore' },
    )
    child.on('error', () => {})
  } catch {
    /* 忽略 */
  }
}

/**
 * 把文本送进当前焦点输入框：写剪贴板 + SendKeys 发 Ctrl+V。
 *
 * 为什么改成 SendKeys：`keybd_event` 从独立进程发键时，在部分应用（Electron 窗口）
 * 里收不到，用户实测要手动按 Ctrl+V 才能粘上。SendKeys 走的是"当前活动窗口"这条正路。
 *
 * 故意**不自动回车**——粘错了还能改，自动发送就救不回来了。
 */
export function pasteText(text, { autoEnter = false } = {}) {
  const one = String(text).replace(/\r?\n/g, ' ').replace(/'/g, "''")

  const runSendKeys = () =>
    new Promise((resolve) => {
      const script = [
        'Add-Type -AssemblyName System.Windows.Forms',
        `Set-Clipboard -Value '${one}'`,
        'Start-Sleep -Milliseconds 60',
        "[System.Windows.Forms.SendKeys]::SendWait('^v')",
        autoEnter ? "Start-Sleep -Milliseconds 120; [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')" : "Write-Output 'pasted'",
      ].join('\n')
      const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-Command', script], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      let err = ''
      child.stderr.on('data', (c) => {
        err += c.toString('utf8')
      })
      child.stdout.on('data', () => {})
      child.on('error', (e) => resolve({ ok: false, reason: e.message }))
      child.on('exit', (code) =>
        resolve({ ok: code === 0, reason: code === 0 ? '' : `SendKeys 退出 ${code}${err ? '：' + err.trim().slice(0, 120) : ''}` }),
      )
    })

  // 老路：keybd_event。SendKeys 在某些环境被拦时还能兜住。
  const runKeybd = () =>
    new Promise((resolve) => {
      const script = [
        'Add-Type -AssemblyName System.Windows.Forms',
        `Set-Clipboard -Value '${one}'`,
        'Add-Type @"',
        'using System;using System.Runtime.InteropServices;',
        'public class PK { [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra); }',
        '"@',
        'Start-Sleep -Milliseconds 40',
        '[PK]::keybd_event(0x11,0,0,[UIntPtr]::Zero)',
        '[PK]::keybd_event(0x56,0,0,[UIntPtr]::Zero)',
        'Start-Sleep -Milliseconds 40',
        '[PK]::keybd_event(0x56,0,2,[UIntPtr]::Zero)',
        '[PK]::keybd_event(0x11,0,2,[UIntPtr]::Zero)',
        autoEnter ? 'Start-Sleep -Milliseconds 100; [PK]::keybd_event(0x0D,0,0,[UIntPtr]::Zero); [PK]::keybd_event(0x0D,0,2,[UIntPtr]::Zero)' : "Write-Output 'pasted'",
      ].join('\n')
      const child = spawn('powershell.exe', ['-NoProfile', '-Command', script], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      child.on('error', (e) => resolve({ ok: false, reason: e.message }))
      child.on('exit', (code) => resolve({ ok: code === 0, reason: code === 0 ? '' : `keybd 退出 ${code}` }))
    })

  return runSendKeys().then((r) => (r.ok ? r : runKeybd().then((r2) => (r2.ok ? { ok: true, via: 'keybd' } : { ok: false, reason: `${r.reason} / ${r2.reason}` }))))
}
