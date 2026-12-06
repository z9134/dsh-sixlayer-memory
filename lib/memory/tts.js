/**
 * tts.js —— 让桌宠的声音念出回复（edge-tts，免 key）。
 *
 * 用的是 dsh-pet 装的那份 `@andresaya/edge-tts`（同一个引擎、同一批音色），
 * 所以听起来和桌宠自己说话一模一样，而且**不需要任何 API key**。
 *
 * 播放走 ffplay（ffmpeg 自带）；没有 ffplay 就用 PowerShell 的 MediaPlayer。
 * 全部失败只是"没声音"，绝不影响对话本身。
 *
 * @module memory/tts
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { resolveFfmpeg } from './asr.js'

const require_ = createRequire(fileURLToPath(import.meta.url))
export const DEFAULT_VOICE = 'zh-CN-XiaoxiaoNeural'

/** 去掉 markdown/代码块/表格，只留能念的句子。 */
export function speakable(text, { maxChars = 220 } = {}) {
  const raw = String(text ?? '')
  const body = []
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim()
    if (!t) continue
    // 标题行（#、==）念出来很怪，整行丢掉；代码块围栏、表格分隔行也丢
    if (/^#{1,6}\s+/.test(t) || /^[-=]{3,}$/.test(t) || /^```/.test(t)) continue
    if (t.includes('-') && /^\|?[\s:|-]+\|?$/.test(t)) continue
    body.push(t.replace(/^[-*+]\s+/, ''))
  }
  let s = body.join(' ')
  s = s.replace(/`([^`]*)`/g, '$1')
  s = s.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
  s = s.replace(/^\s*[-*+]\s+/g, '')
  s = s.replace(/\|/g, ' ')
  s = s.replace(/[*_~>]/g, '')
  s = s.replace(/https?:\/\/\S+/g, '链接')
  s = s.replace(/\s+/g, ' ').trim()
  if (s.length <= maxChars) return s
  // 尽量在句号处截断，别把半句话念出去
  const cut = s.slice(0, maxChars)
  const lastStop = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'), cut.lastIndexOf('. '))
  return (lastStop > maxChars * 0.5 ? cut.slice(0, lastStop + 1) : cut) + '…'
}

/** 找 edge-tts 模块（优先 dsh-pet 装的那份）。 */
export function loadEdgeTts({ env = process.env, extraDirs = [] } = {}) {
  const dirs = [...extraDirs]
  const homes = [env.DSH_HOME, env.USERPROFILE ? path.join(env.USERPROFILE, '.dsh') : ''].filter(Boolean)
  for (const home of homes) {
    dirs.push(path.join(home, 'profiles', 'desktop', 'node_modules', '@andresaya', 'edge-tts'))
    dirs.push(path.join(home, 'profiles', 'node_modules', '@andresaya', 'edge-tts'))
    dirs.push(path.join(home, 'memory-core', 'runtime', 'node_modules', '@andresaya', 'edge-tts'))
  }
  for (const dir of dirs) {
    try {
      return require_(dir)
    } catch {
      /* 换下一个 */
    }
  }
  return null
}

/** 找一个能播 mp3 的播放器。 */
export function resolvePlayer({ env = process.env } = {}) {
  const home = env.DSH_HOME || (env.USERPROFILE ? path.join(env.USERPROFILE, '.dsh') : '')
  const candidates = [
    env.DSH_FFMPEG_PATH ? path.join(path.dirname(env.DSH_FFMPEG_PATH), 'ffplay.exe') : '',
    home ? path.join(home, 'tools', 'ffmpeg', 'bin', 'ffplay.exe') : '',
    'ffplay.exe',
  ].filter(Boolean)
  for (const p of candidates) {
    if (!p.includes(path.sep)) return p
    if (fs.existsSync(p)) return p
  }
  return ''
}

/** 正在播放的进程（用于"开口就打断"）。 */
const playing = new Set()

/**
 * 打断当前朗读：杀掉正在播的进程。
 * 对应 dsh-talk 里的 `talk/interrupt`（"开始说话即停止播放"）——只是我们不需要那套 Remote 端点，
 * 一个进程表就够了。
 * @returns {number} 打断了几路
 */
export function stopSpeech() {
  let killed = 0
  for (const child of playing) {
    try {
      child.kill()
      killed += 1
    } catch {
      /* 已经结束 */
    }
  }
  playing.clear()
  return killed
}

/** 当前是否在念。 */
export function isSpeaking() {
  return playing.size > 0
}

/**
 * 合成并播放一句。
 * @returns {Promise<{ok:boolean, file?:string, chars?:number, reason?:string}>}
 */
export async function speak(text, { voice = DEFAULT_VOICE, outDir = '', rate = '+0%', volume = '+0%', logger = () => {} } = {}) {
  const say = speakable(text)
  if (!say) return { ok: false, reason: '没有可念的内容' }
  const mod = loadEdgeTts()
  if (!mod) return { ok: false, reason: '找不到 edge-tts（dsh-pet 没装？）' }
  const dir = outDir || path.join(os.tmpdir(), 'dsh-memory-tts')
  let file
  try {
    fs.mkdirSync(dir, { recursive: true })
    file = path.join(dir, `say-${Date.now()}.mp3`)
  } catch (error) {
    return { ok: false, reason: error.message }
  }
  try {
    const TTS = mod.EdgeTTS ?? mod.default ?? mod
    const tts = new TTS()
    if (typeof tts.generate === 'function') {
      // generate() 返回 { audio, format }，是最稳的一条；synthesize() 的落盘参数各版本不一致
      const result = await tts.generate(say, voice, { rate, volume })
      const audio = result?.audio ?? result?.data ?? null
      if (!audio) throw new Error('generate() 没有返回音频')
      const ext = result?.format === 'webm' ? 'webm' : 'mp3'
      file = file.replace(/\.mp3$/, '.' + ext)
      fs.writeFileSync(file, Buffer.from(audio))
    } else {
      await tts.synthesize(say, voice, { rate, volume, outputFile: file })
    }
  } catch (error) {
    return { ok: false, reason: `合成失败：${error?.message ?? error}` }
  }
  if (!fs.existsSync(file)) return { ok: false, reason: '合成没有产出文件' }
  const player = resolvePlayer()
  if (player) {
    const viaFfplay = await new Promise((resolve) => {
      let settled = false
      try {
        const p = spawn(player, ['-nodisp', '-autoexit', '-loglevel', 'quiet', file], { windowsHide: true, stdio: 'ignore' })
        playing.add(p)
        p.on('exit', () => playing.delete(p))
        p.on('error', () => {
          playing.delete(p)
          if (!settled) { settled = true; resolve(false) }
        })
        p.on('exit', (code) => {
          if (!settled) { settled = true; resolve(code === 0 || code === null) }
        })
        setTimeout(() => { if (!settled) { settled = true; resolve(true) } }, 1500)
      } catch {
        resolve(false)
      }
    })
    if (viaFfplay) return { ok: true, file, chars: say.length, player: 'ffplay' }
    logger('ffplay 不可用，改用 SoundPlayer')
  }
  // 没有 ffplay：mp3 → wav，再用 SoundPlayer 播（SoundPlayer 不认 mp3）
  const wav = await toWav(file)
  if (!wav) return { ok: false, reason: '没有可用的播放器', file }
  try {
    const p = spawn('powershell.exe', ['-NoProfile', '-Command', `(New-Object Media.SoundPlayer '${wav}').PlaySync()`], {
      windowsHide: true,
      stdio: 'ignore',
    })
    playing.add(p)
    p.on('exit', () => playing.delete(p))
    p.on('error', () => playing.delete(p))
    return { ok: true, file, wav, chars: say.length, player: 'soundplayer' }
  } catch (error) {
    return { ok: false, reason: '播放失败：' + (error?.message ?? error), file }
  }
}

/** mp3 → wav（24k 单声道），给 SoundPlayer 用。 */
function toWav(mp3) {
  return new Promise((resolve) => {
    const ffmpeg = resolveFfmpeg()
    const wav = mp3.replace(/\.(mp3|webm)$/i, '.wav')
    try {
      const p = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', mp3, '-ar', '24000', '-ac', '1', '-y', wav], {
        windowsHide: true,
        stdio: 'ignore',
      })
      p.on('error', () => resolve(''))
      p.on('exit', (code) => resolve(code === 0 && fs.existsSync(wav) ? wav : ''))
    } catch {
      resolve('')
    }
  })
}
