/**
 * asr-eval.mjs —— 语音识别的"尺子"：用固定句子测字错率（CER），引擎之间才有可比性。
 *
 * 句子集在 tests/asr-set.json：
 *   { "sentences": [ { "id": "s01", "text": "帮我看一下后室第三关怎么走", "wav": "可选，你自己的录音" } ] }
 *
 * 没给 wav 的句子用系统 TTS（SAPI）合成一段音频来测——合成音干净，数字会偏乐观，
 * 但它能稳定反映"引擎之间的相对差距"；你自己的录音才是真实水平，放进去就会优先用它。
 *
 * 用法：
 *   node tools/asr-eval.mjs               # 全部句子，流式 + 终稿各测一遍
 *   node tools/asr-eval.mjs --engine=stream
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require_ = createRequire(fileURLToPath(import.meta.url))
const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const sherpa = require_(path.join(home, 'memory-core', 'runtime', 'node_modules', 'sherpa-onnx-node'))

const STREAM_DIR = path.join(home, 'memory-core', 'models', 'streaming-zh-14M')
const FINAL_DIR = path.join(home, 'memory-core', 'models', 'sensevoice')
const SET_FILE = path.join('tests', 'asr-set.json')
const TMP = path.join(os.tmpdir(), 'asr-eval')
fs.mkdirSync(TMP, { recursive: true })

/** 字错率：编辑距离 / 参考长度（去掉标点与空白再比）。 */
export function cer(ref, hyp) {
  const clean = (s) => String(s ?? '').replace(/[\s，。！？、,.!?"'':；;（）()\[\]【】—…·]/g, '')
  const a = [...clean(ref)]
  const b = [...clean(hyp)]
  if (a.length === 0) return b.length === 0 ? 0 : 1
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j += 1) dp[0][j] = j
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
  }
  return dp[a.length][b.length] / a.length
}

function synth(text, out) {
  const esc = text.replace(/'/g, "''")
  try {
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$v = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like 'zh*' } | Select-Object -First 1
if (-not $v) { exit 2 }
$s.SelectVoice($v.VoiceInfo.Name)
$s.SetOutputToWaveFile('${out.replace(/\\/g, '\\\\')}')
$s.Speak('${esc}')
$s.Dispose()`,
      ],
      { windowsHide: true, timeout: 40000 },
    )
    return fs.existsSync(out)
  } catch {
    return false
  }
}

function decodeStream(wav) {
  const rec = new sherpa.OnlineRecognizer({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      transducer: {
        encoder: path.join(STREAM_DIR, 'encoder-epoch-99-avg-1.onnx'),
        decoder: path.join(STREAM_DIR, 'decoder-epoch-99-avg-1.onnx'),
        joiner: path.join(STREAM_DIR, 'joiner-epoch-99-avg-1.onnx'),
      },
      tokens: path.join(STREAM_DIR, 'tokens.txt'),
      numThreads: 1,
      provider: 'cpu',
      debug: 0,
    },
  })
  const wave = sherpa.readWave(wav)
  const s = rec.createStream('')
  s.acceptWaveform({ samples: wave.samples, sampleRate: wave.sampleRate })
  s.inputFinished()
  while (rec.isReady(s)) rec.decode(s)
  return rec.getResult(s).text
}

let finalRec = null
function decodeFinal(wav) {
  if (!finalRec) {
    finalRec = new sherpa.OfflineRecognizer({
      featConfig: { sampleRate: 16000, featureDim: 80 },
      modelConfig: {
        senseVoice: { model: path.join(FINAL_DIR, 'model.int8.onnx'), language: 'auto', useInverseTextNormalization: 1 },
        tokens: path.join(FINAL_DIR, 'tokens.txt'),
        numThreads: 2,
        provider: 'cpu',
        debug: 0,
      },
    })
  }
  const wave = sherpa.readWave(wav)
  const st = finalRec.createStream()
  st.acceptWaveform({ samples: wave.samples, sampleRate: wave.sampleRate })
  finalRec.decode(st)
  return finalRec.getResult(st).text
}

const engineArg = (process.argv.find((a) => a.startsWith('--engine=')) ?? '').split('=')[1] || 'both'
if (!fs.existsSync(SET_FILE)) {
  console.error('缺少句子集：' + SET_FILE)
  process.exit(2)
}
const set = JSON.parse(fs.readFileSync(SET_FILE, 'utf8'))
const rows = []
for (const item of set.sentences) {
  const wav = item.wav && fs.existsSync(item.wav) ? item.wav : path.join(TMP, `${item.id}.wav`)
  const fresh = !fs.existsSync(wav)
  if (fresh && !synth(item.text, wav)) {
    rows.push({ id: item.id, text: item.text, stream: '', final: '', note: '合成失败' })
    continue
  }
  const out = { id: item.id, text: item.text, source: fresh ? '合成' : (item.wav ? '真人' : '缓存') }
  if (engineArg === 'both' || engineArg === 'stream') {
    try {
      out.stream = decodeStream(wav)
    } catch (e) {
      out.stream = ''
      out.streamErr = e.message
    }
  }
  if (engineArg === 'both' || engineArg === 'final') {
    try {
      out.final = decodeFinal(wav)
    } catch (e) {
      out.final = ''
      out.finalErr = e.message
    }
  }
  rows.push(out)
}

const avg = (key) => {
  const vals = rows.filter((r) => r[key] !== undefined && r[key] !== '').map((r) => cer(r.text, r[key]))
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : NaN
}
console.log('\n句子集：' + rows.length + ' 条（' + SET_FILE + '）')
for (const r of rows) {
  const cs = r.stream !== undefined ? cer(r.text, r.stream) : NaN
  const cf = r.final !== undefined ? cer(r.text, r.final) : NaN
  console.log(`\n[${r.id}] ${r.text}  (${r.source ?? ''})`)
  if (r.stream !== undefined) console.log('  流式:', r.stream || '(空)', Number.isNaN(cs) ? '' : `CER ${(cs * 100).toFixed(1)}%`)
  if (r.final !== undefined) console.log('  终稿:', r.final || '(空)', Number.isNaN(cf) ? '' : `CER ${(cf * 100).toFixed(1)}%`)
}
console.log('\n平均 CER —— 流式: ' + (Number.isNaN(avg('stream')) ? '-' : (avg('stream') * 100).toFixed(1) + '%') + ' | 终稿: ' + (Number.isNaN(avg('final')) ? '-' : (avg('final') * 100).toFixed(1) + '%'))
