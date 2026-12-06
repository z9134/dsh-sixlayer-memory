/** p37：终稿识别（SenseVoice 整段重解）—— 有模型就跑真解码，没模型就验证优雅降级 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { FinalRecognizer, createFinalRecognizer, resolveFinalModel } from '../lib/memory/final-asr.js'

let pass = 0
let fail = 0
function ok(name, cond, extra = '') {
  if (cond) { pass += 1; console.log('  ok  ' + name) } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')) }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'p37-final-'))

// ---------- 1. 没装模型时必须优雅返回 ----------
ok('找不到模型时返回空串', resolveFinalModel({ dataDir: tmp, env: { DSH_HOME: tmp } }) === '')
ok('createFinalRecognizer 拿不到模型时返回 null', createFinalRecognizer({ dataDir: tmp, env: { DSH_HOME: tmp } }) === null)

const fake = new FinalRecognizer({ modelDir: '', sherpa: null })
ok('不可用时 available=false', fake.available === false)
const r0 = await fake.decodeFile('whatever.wav')
ok('不可用时 decodeFile 给原因而不抛', r0.ok === false && /模型/.test(r0.reason), JSON.stringify(r0))
ok('status 字段齐全', ['available', 'loaded', 'modelDir', 'language'].every((k) => k in fake.status()), JSON.stringify(fake.status()))

// ---------- 2. 装了就真解一段 ----------
const real = createFinalRecognizer({})
if (!real) {
  console.log('  (跳过真实解码：这台机器没装 SenseVoice 模型)')
} else {
  ok('真机：识别器可用', real.available === true)
  const wav = path.join(process.env.TEMP || os.tmpdir(), 'sapi-p37.wav')
  try {
    const { execFileSync } = await import('node:child_process')
    execFileSync('powershell.exe', ['-NoProfile', '-Command', `
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$v = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like 'zh*' } | Select-Object -First 1
if (-not $v) { exit 2 }
$s.SelectVoice($v.VoiceInfo.Name)
$s.SetOutputToWaveFile('${wav.replace(/\\/g, '\\\\')}')
$s.Speak('帮我看一下后室第三关怎么走')
$s.Dispose()
`], { windowsHide: true, timeout: 30000 })
  } catch {
    /* 没中文语音就跳过 */
  }
  if (fs.existsSync(wav)) {
    const r = await real.decodeFile(wav)
    ok('真机：解码成功', r.ok === true, JSON.stringify(r))
    if (r.ok) {
      console.log('      终稿：' + r.text + '（' + r.ms + 'ms）')
      ok('真机：识别出了"后X第三关"', /后.第三关/.test(r.text), r.text)
      ok('真机：耗时在 5 秒内', r.ms < 5000, String(r.ms))
    }
  } else {
    console.log('  (跳过真实解码：没合成出测试音频)')
  }
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\nP37 ${fail === 0 ? 'OK' : 'FAIL'}  pass=${pass} fail=${fail}`)
process.exit(fail === 0 ? 0 : 1)
