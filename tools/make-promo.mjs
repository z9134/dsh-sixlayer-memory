/**
 * make-promo.mjs —— 生成推广视频（纯 ffmpeg 合成：卡片 + 中文旁白 + 字幕）。
 *
 * 为什么不用录屏：录屏要"边操作边录"，而我这条链路里没有可靠的 UI 驱动；
 * 卡片式（motion graphics）反而稳定、可重跑、不会因为窗口位置变了就废掉。
 *
 * 每个镜头长度 = 该句旁白的实际时长 + 0.6s 余量，所以永远不会"话没说完就切走"。
 *
 * 用法：node tools/make-promo.mjs [--out=D:/path/promo.mp4]
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'

const BUILD = path.join(os.tmpdir(), 'promo', 'build')
fs.mkdirSync(BUILD, { recursive: true })
const FONT_BD = 'C:/Windows/Fonts/msyhbd.ttc'
const FONT = 'C:/Windows/Fonts/msyh.ttc'
const MONO = 'C:/Windows/Fonts/consola.ttf'
const BIN = path.join(process.env.USERPROFILE, '.dsh', 'tools', 'ffmpeg', 'bin')
const ffmpeg = path.join(BIN, 'ffmpeg.exe')

const W = 1920
const H = 1080
const BG = '0x0a1220'
const ACCENT = '0x7fb2ff'

const F = (p) => p.replace(/\\/g, '/').replace(/:/g, '\\:')
const sh = (bin, args) => execFileSync(bin, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

function dur(file) {
  // 这台机器只装了 ffmpeg 没装 ffprobe，所以直接读 WAV 头算时长（PCM 精确）
  const buf = fs.readFileSync(file)
  if (buf.toString('ascii', 0, 4) !== 'RIFF') throw new Error('不是 WAV: ' + file)
  let byteRate = 0
  let dataSize = 0
  let off = 12
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4)
    const size = buf.readUInt32LE(off + 4)
    if (id === 'fmt ') byteRate = buf.readUInt32LE(off + 16)
    if (id === 'data') {
      dataSize = size
      break
    }
    off += 8 + size + (size % 2)
  }
  if (!byteRate || !dataSize) throw new Error('WAV 头解析失败: ' + file)
  return dataSize / byteRate
}

function tts(text, out) {
  const esc = text.replace(/'/g, "''")
  sh('powershell.exe', [
    '-NoProfile',
    '-Command',
    `Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$v = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like 'zh*' } | Select-Object -First 1
if ($v) { $s.SelectVoice($v.VoiceInfo.Name) }
$s.Rate = 2
$s.SetOutputToWaveFile('${out.replace(/\\/g, '\\\\')}')
$s.Speak('${esc}')
$s.Dispose()`,
  ])
  return dur(out)
}

/** 文字层：出场淡入 + 可选上浮。表达式里的逗号必须转义，否则会被当成滤镜分隔符。 */
function txt(file, text, size, x, y, color = 'white', extra = '') {
  const esc = (v) => String(v).replace(/,/g, '\\,')
  const body = [
    `fontfile='${F(file)}'`,
    `text='${text.replace(/'/g, "\\'").replace(/:/g, '\\:')}'`,
    `fontcolor=${color}`,
    `fontsize=${size}`,
    `x=${x}`,
    `y=${y}`,
    `alpha='min(t/0.4\\,1)'`,
  ]
  if (extra) body.push(extra.replace(/,/g, '\\,'))
  return `drawtext=${body.join(':')}`
}

const scenes = [
  {
    title: 'AI 助手的老毛病',
    line: '换个会话，它就把你忘了。',
    sub: ['换个会话', '它就把你忘了'],
    kind: 'pain',
  },
  {
    title: '装一个不会忘事的脑子',
    line: '一行命令装好。',
    sub: ['dsh plugin add dsh-sixlayer-memory'],
    kind: 'terminal',
  },
  {
    title: '六层记忆',
    line: '每一轮都按你的话，自动找回相关记忆。',
    sub: ['每一轮按你的话', '自动找回相关记忆'],
    kind: 'layers',
  },
  {
    title: '按住说话',
    line: '按住这个键说话，松开就发出去，不用点输入框。',
    sub: ['按住 Alt+V 说话', '松开就发出去'],
    kind: 'key',
  },
  {
    title: '它还能看你屏幕',
    line: '打游戏卡关，问一句往左还是往右。',
    sub: ['打游戏问：往左还是往右？'],
    kind: 'frame',
  },
  {
    title: '全部在本地',
    line: 'SQLite 存着，每条写入都留痕。开源免费。',
    sub: ['SQLite + 哈希审计链', '开源免费'],
    kind: 'outro',
  },
]

function filtersFor(s) {
  const f = [`drawbox=x=0:y=0:w=${W}:h=${H}:color=${BG}:t=fill`]
  // 顶部标题
  f.push(txt(FONT_BD, s.title, 56, '(w-text_w)/2', '110', ACCENT))
  // 标题下的细线（drawbox 里写 (w-160)/2 会被当 0，所以直接算成数字）
  f.push(`drawbox=x=${(W - 160) / 2}:y=190:w=160:h=4:color=${ACCENT}@0.6:t=fill`)

  if (s.kind === 'pain') {
    f.push(txt(FONT_BD, s.sub[0], 110, '(w-text_w)/2', '420'))
    f.push(txt(FONT_BD, s.sub[1], 110, '(w-text_w)/2', '570', '0xff8a8a'))
  } else if (s.kind === 'terminal') {
    // 终端窗口
    f.push(`drawbox=x=260:y=360:w=${W - 520}:h=260:color=0x111a2b:t=fill`)
    f.push(`drawbox=x=260:y=360:w=${W - 520}:h=52:color=0x1b2740:t=fill`)
    f.push(`drawbox=x=300:y=380:w=14:h=14:color=0xff5f57:t=fill`)
    f.push(`drawbox=x=326:y=380:w=14:h=14:color=0xfebc2e:t=fill`)
    f.push(`drawbox=x=352:y=380:w=14:h=14:color=0x28c840:t=fill`)
    f.push(txt(MONO, 'powershell', 26, '400', '376', '0x93a4c3'))
    f.push(txt(MONO, 'PS> dsh plugin add dsh-sixlayer-memory', 40, '300', '450', '0x9ae6b4'))
    f.push(txt(FONT, '✓ 已安装 dsh-sixlayer-memory', 34, '300', '540', '0x8ab4f8', "enable='gt(t,1.2)'"))
  } else if (s.kind === 'layers') {
    const names = ['L1 闪存', 'L2 情景', 'L3 长期', 'L4 知识', 'L5 沉淀', 'L6 归档']
    names.forEach((n, i) => {
      const y = 300 + i * 92
      f.push(`drawbox=x=430:y=${y}:w=760:h=66:color=0x16233a:t=fill:enable='gt(t,${(i * 0.12).toFixed(2)})'`)
      f.push(txt(FONT_BD, n, 36, '460', String(y + 16), '0xdbe7ff', `enable='gt(t,${(i * 0.12).toFixed(2)})'`))
    })
    f.push(txt(FONT, '→ 自动召回', 40, '1240', '560', ACCENT, "enable='gt(t,0.9)'"))
  } else if (s.kind === 'key') {
    // 键帽
    f.push(`drawbox=x=750:y=380:w=420:h=150:color=0x1e2c45:t=fill`)
    f.push(`drawbox=x=750:y=380:w=420:h=150:color=${ACCENT}@0.9:t=6`)
    f.push(txt(MONO, 'Alt + V', 64, '(w-text_w)/2', '412', 'white'))
    f.push(txt(FONT, '按住说话 · 松手就发', 44, '(w-text_w)/2', '580', '0xbcd0ee'))
    f.push(txt(FONT, '不用点输入框', 40, '(w-text_w)/2', '660', '0x7f9cbd'))
  } else if (s.kind === 'frame') {
    f.push(`drawbox=x=460:y=330:w=1000:h=520:color=0x101a2b:t=fill`)
    f.push(`drawbox=x=460:y=330:w=1000:h=520:color=${ACCENT}@0.8:t=4`)
    f.push(txt(FONT, '现在是什么画面？', 40, '520', '380', '0x9fb4d4'))
    f.push(txt(FONT_BD, '往左还是往右', 72, '520', '560', 'white'))
  } else if (s.kind === 'outro') {
    f.push(txt(FONT_BD, 'github.com/z9134/dsh-sixlayer-memory', 52, '(w-text_w)/2', '380', 'white'))
    f.push(txt(FONT, 'dsh plugin add dsh-sixlayer-memory', 40, '(w-text_w)/2', '500', ACCENT))
    f.push(txt(FONT, '数据全在本机 · 零外部依赖', 34, '(w-text_w)/2', '600', '0x7f9cbd'))
  }

  // 底部字幕
  s.sub.forEach((line, i) => {
    if (s.kind === 'pain' || s.kind === 'terminal' || s.kind === 'layers') return // 已经在画面里
    f.push(txt(FONT, line, 46, '(w-text_w)/2', String(H - 220 + i * 68), '0xdbe7ff'))
  })
  f.push(`drawbox=x=0:y=${H - 90}:w=${W}:h=4:color=${ACCENT}@0.45:t=fill`)
  return f.join(',')
}

const parts = []
let total = 0
for (let i = 0; i < scenes.length; i += 1) {
  const s = scenes[i]
  const wav = path.join(BUILD, `s${i}.wav`)
  const seconds = tts(s.line, wav) + 0.7
  const out = path.join(BUILD, `part${i}.mp4`)
  sh(ffmpeg, [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', `color=c=${BG}:s=${W}x${H}:r=30:d=${seconds}`,
    '-i', wav,
    '-vf', filtersFor(s),
    '-map', '0:v:0', '-map', '1:a:0',
    '-t', String(seconds),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'medium', '-crf', '20',
    '-c:a', 'aac', '-b:a', '128k', '-ar', '48000',
    out,
  ])
  parts.push(out)
  total += seconds
  console.log(`镜头 ${i + 1}/${scenes.length} "${s.title}" ${seconds.toFixed(1)}s`)
}

const listFile = path.join(BUILD, 'list.txt')
fs.writeFileSync(listFile, parts.map((p) => `file '${p.replace(/\\/g, '/')}'`).join('\n'), 'utf8')
const outArg = (process.argv.find((a) => a.startsWith('--out=')) ?? '').split('=')[1]
const final = outArg || path.join(os.tmpdir(), 'promo.mp4')
fs.mkdirSync(path.dirname(final), { recursive: true })
sh(ffmpeg, ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', final])
const size = (fs.statSync(final).size / 1048576).toFixed(2)
console.log(`\n完成：${final} · ${total.toFixed(1)} 秒 · ${size} MB`)
