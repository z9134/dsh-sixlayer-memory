/**
 * make-short.mjs —— 15 秒竖屏短视频（1080x1920，小红书/抖音通用 9:16）。
 *
 * 节奏照短视频来：每句话都很短，画面 2.5–3.5 秒一换，旁白语速拉快。
 * 用法：node tools/make-short.mjs [--out=D:/path/short.mp4]
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'

const BUILD = path.join(os.tmpdir(), 'promo-short', 'build')
fs.mkdirSync(BUILD, { recursive: true })
const FONT_BD = 'C:/Windows/Fonts/msyhbd.ttc'
const FONT = 'C:/Windows/Fonts/msyh.ttc'
const MONO = 'C:/Windows/Fonts/consola.ttf'
const BIN = path.join(process.env.USERPROFILE, '.dsh', 'tools', 'ffmpeg', 'bin')
const ffmpeg = path.join(BIN, 'ffmpeg.exe')

const W = 1080
const H = 1920
const BG = '0x0a1220'
const ACCENT = '0x7fb2ff'

const F = (p) => p.replace(/\\/g, '/').replace(/:/g, '\\:')
const sh = (bin, args) => execFileSync(bin, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

function wavDur(file) {
  const buf = fs.readFileSync(file)
  if (buf.toString('ascii', 0, 4) !== 'RIFF') throw new Error('不是 WAV')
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
  return dataSize / byteRate
}

function tts(text, out, rate = 4) {
  const esc = text.replace(/'/g, "''")
  sh('powershell.exe', [
    '-NoProfile',
    '-Command',
    `Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$v = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like 'zh*' } | Select-Object -First 1
if ($v) { $s.SelectVoice($v.VoiceInfo.Name) }
$s.Rate = ${Number(rate) || 4}
$s.SetOutputToWaveFile('${out.replace(/\\/g, '\\\\')}')
$s.Speak('${esc}')
$s.Dispose()`,
  ])
  return wavDur(out)
}

/** 整体下移，让内容在竖屏里垂直居中 */
const DY = 130

/** 大字居中（支持多行），带淡入 */
function big(lines, size, top, color = 'white', fontFile = FONT_BD) {
  const out = []
  lines.forEach((line, i) => {
    out.push(
      `drawtext=fontfile='${F(fontFile)}':text='${line.replace(/'/g, "\\'")}':fontcolor=${color}:fontsize=${size}:x=(w-text_w)/2:y=${top + DY + i * (size + 26)}:alpha='min(t/0.25\\,1)'`,
    )
  })
  return out
}

const beats = [
  {
    line: 'AI 再也不会把我忘了',
    render: () => [
      ...big(['AI 再也不会'], 96, 640),
      ...big(['把我忘了'], 96, 780, '0x7fb2ff'),
      `drawbox=x=${(W - 120) / 2}:y=980:w=120:h=6:color=${ACCENT}:t=fill`,
    ],
  },
  {
    line: '按住 Alt 加 V 说话',
    render: () => {
      const kw = 620
      const kh = 200
      const kx = (W - kw) / 2
      const ky = 720 + DY
      return [
        ...big(['按住键说话'], 92, 520),
        `drawbox=x=${kx}:y=${ky}:w=${kw}:h=${kh}:color=0x1e2c45:t=fill`,
        `drawbox=x=${kx}:y=${ky}:w=${kw}:h=${kh}:color=${ACCENT}@0.95:t=6`,
        `drawtext=fontfile='${F(MONO)}':text='Alt + V':fontcolor=white:fontsize=88:x=(w-text_w)/2:y=${ky + 52}:alpha='min(t/0.25\\,1)'`,
      ]
    },
  },
  {
    line: '松开就发出去',
    render: () => [...big(['松开'], 110, 640), ...big(['就发出去'], 110, 780, '0x9ae6b4')],
  },
  {
    line: '它还能看你屏幕',
    render: () => {
      const fw = 860
      const fh = 560
      const fx = (W - fw) / 2
      const fy = 600 + DY
      return [
        ...big(['它还能看你屏幕'], 84, 440),
        `drawbox=x=${fx}:y=${fy}:w=${fw}:h=${fh}:color=0x101a2b:t=fill`,
        `drawbox=x=${fx}:y=${fy}:w=${fw}:h=${fh}:color=${ACCENT}@0.85:t=5`,
        `drawtext=fontfile='${F(FONT)}':text='现在是什么画面？':fontcolor=0x9fb4d4:fontsize=40:x=${fx + 56}:y=${fy + 60}:alpha='min(t/0.25\\,1)'`,
        `drawtext=fontfile='${F(FONT_BD)}':text='往左还是往右':fontcolor=white:fontsize=72:x=${fx + 56}:y=${fy + 220}:alpha='min(t/0.25\\,1)'`,
      ]
    },
  },
  {
    line: '全在你自己的电脑上',
    render: () => [
      ...big(['全在你'], 100, 640),
      ...big(['自己的电脑上'], 100, 780, '0x9ae6b4'),
      `drawtext=fontfile='${F(FONT)}':text='SQLite + 哈希审计链':fontcolor=0x7f9cbd:fontsize=44:x=(w-text_w)/2:y=1010:alpha='min(t/0.25\\,1)'`,
    ],
  },
  {
    line: '开源免费一行装好',
    render: () => [
      ...big(['开源免费'], 96, 620),
      ...big(['一行装好'], 96, 760, ACCENT),
      `drawtext=fontfile='${F(MONO)}':text='dsh plugin add dsh-sixlayer-memory':fontcolor=0x9ae6b4:fontsize=38:x=(w-text_w)/2:y=1060:alpha='min(t/0.25\\,1)'`,
    ],
  },
]

const parts = []
let total = 0
for (let i = 0; i < beats.length; i += 1) {
  const b = beats[i]
  const wav = path.join(BUILD, `b${i}.wav`)
  const secs = Math.max(2.45, tts(b.line, wav) + 0.35)
  const out = path.join(BUILD, `part${i}.mp4`)
  const filters = [
    `drawbox=x=0:y=0:w=${W}:h=${H}:color=${BG}:t=fill`,
    ...b.render(),
    // 底部固定条：平衡画面重心，也让人记住名字
    `drawbox=x=110:y=1650:w=${W - 220}:h=4:color=${ACCENT}@0.35:t=fill`,
    `drawtext=fontfile='${F(FONT)}':text='dsh-sixlayer-memory':fontcolor=0x4f6a8c:fontsize=34:x=(w-text_w)/2:y=1700`,
    `drawtext=fontfile='${F(FONT)}':text='DeepSeek Harness 插件':fontcolor=0x3f5673:fontsize=28:x=(w-text_w)/2:y=1758`,
  ]
  sh(ffmpeg, [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', `color=c=${BG}:s=${W}x${H}:r=30:d=${secs}`,
    '-i', wav,
    '-vf', filters.join(','),
    '-map', '0:v:0', '-map', '1:a:0',
    '-t', String(secs),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'medium', '-crf', '20',
    '-c:a', 'aac', '-b:a', '128k', '-ar', '48000',
    out,
  ])
  parts.push(out)
  total += secs
  console.log(`第 ${i + 1}/${beats.length} 拍 "${b.line}" ${secs.toFixed(1)}s`)
}

const listFile = path.join(BUILD, 'list.txt')
fs.writeFileSync(listFile, parts.map((p) => `file '${p.replace(/\\/g, '/')}'`).join('\n'), 'utf8')
const outArg = (process.argv.find((a) => a.startsWith('--out=')) ?? '').split('=')[1]
const final = outArg || path.join(os.tmpdir(), 'short-15s.mp4')
fs.mkdirSync(path.dirname(final), { recursive: true })
sh(ffmpeg, ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', final])
console.log(`\n完成：${final} · ${total.toFixed(1)} 秒 · ${(fs.statSync(final).size / 1048576).toFixed(2)} MB`)
