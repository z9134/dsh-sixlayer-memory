/** p32：语音输入（DeepSeek ASR）—— 设备解析 / key 来源 / 真实转写 / 本地保底 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  VoiceRecorder,
  listAudioDevices,
  loadDeepSeekKey,
  parseAudioDevices,
  resolveAsrConfig,
  saveAsrConfig,
  transcribe,
  transcribeLocal,
} from '../lib/memory/asr.js'

let pass = 0
let fail = 0
function ok(name, cond, extra = '') {
  if (cond) { pass += 1; console.log('  ok  ' + name) } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')) }
}

// ---------- 1. 设备解析 ----------
const sample = [
  '[dshow @ 000] "本机麦克风 (适用于数字麦克风的英特尔® 智音技术)" (audio)',
  '[dshow @ 000]   Alternative name "@device_cm_{...}"',
  '[dshow @ 000] "OBS Virtual Camera" (video)',
  '[dshow @ 000] "麦克风 (USB Audio)" (audio)',
].join('\r\n')
const devs = parseAudioDevices(sample)
ok('解析：只取 audio 设备', devs.length === 2 && devs[0].includes('本机麦克风'), JSON.stringify(devs))
ok('解析：video 设备不算', !devs.some((d) => d.includes('OBS')))
ok('解析：空输出返回空数组', parseAudioDevices('').length === 0)

// ---------- 2. key 来源 ----------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'p32-'))
const home = path.join(tmp, 'home')
fs.mkdirSync(home, { recursive: true })
fs.writeFileSync(path.join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  DEEPSEEK_API_KEY: sk-test-123\n', 'utf8')
ok('key：配置优先', loadDeepSeekKey({ config: { apiKey: 'sk-cfg' }, env: { DSH_HOME: home } }).key === 'sk-cfg')
ok('key：环境变量次之', loadDeepSeekKey({ config: {}, env: { DSH_HOME: home, DEEPSEEK_API_KEY: 'sk-env' } }).key === 'sk-env')
const fromCred = loadDeepSeekKey({ config: {}, env: { DSH_HOME: home } })
ok('key：从 credentials 的 refs 读', fromCred.key === 'sk-test-123' && fromCred.source === 'credentials', JSON.stringify(fromCred))
ok('key：都没有时返回空', loadDeepSeekKey({ config: {}, env: { DSH_HOME: path.join(tmp, 'nope') } }).key === '')

// ---------- 3. 配置三层 ----------
ok('配置：默认关闭', resolveAsrConfig({}, tmp).enabled === false)
saveAsrConfig(tmp, { enabled: true, localCommand: 'whisper {file}' })
const cfg = resolveAsrConfig({}, tmp)
ok('配置：写入后读回', cfg.enabled === true && cfg.localCommand === 'whisper {file}', JSON.stringify(cfg))
ok('配置：apiKey 不落盘', !JSON.stringify(fs.readFileSync(path.join(tmp, 'meta', 'asr.json'), 'utf8')).includes('sk-'))
ok('配置：cordis 优先', resolveAsrConfig({ baseUrl: 'http://x' }, tmp).baseUrl === 'http://x')

// ---------- 4. 真机：列设备 + 录 2 秒 ----------
// 麦克风/ffmpeg 是机器相关条件：没有就跳过，不让整套回归因为"这台机器没麦克风"变红
let devices = []
try {
  devices = await listAudioDevices()
} catch {
  devices = []
}
if (devices.length >= 1) {
  ok('真机：至少一个麦克风', true, JSON.stringify(devices))
} else {
  console.log('  (跳过真机麦克风：这台机器没有可用输入设备)')
}

if (devices.length > 0) {
  const rec = new VoiceRecorder({ outDir: path.join(tmp, 'voice'), device: devices[0] })
  const started = await rec.start()
  ok('录音：开始成功', started.ok === true, JSON.stringify(started))
  await new Promise((r) => setTimeout(r, 2000))
  const stopped = await rec.stop()
  ok('录音：停止后有文件', stopped.ok === true && fs.existsSync(stopped.file), JSON.stringify(stopped))
  if (stopped.ok) {
    const size = fs.statSync(stopped.file).size
    ok('录音：文件大小合理（>16KB）', size > 16000, `${size} 字节`)
    const again = await rec.start()
    ok('录音：停止后能再开', again.ok === true, JSON.stringify(again))
    await new Promise((r) => setTimeout(r, 300))
    await rec.stop()
  }
}

// ---------- 5. 真实转写（SAPI 合成一句中文；仅 Windows） ----------
const wav = path.join(tmp, 'speech.wav')
if (process.platform === 'win32') {
  try {
    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-Command', `
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$v = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like 'zh*' } | Select-Object -First 1
if (-not $v) { exit 2 }
$s.SelectVoice($v.VoiceInfo.Name)
$s.SetOutputToWaveFile('${wav.replace(/\\/g, '\\\\')}')
$s.Speak('帮我看一下后室第三关怎么走')
$s.Dispose()
`],
      { windowsHide: true, timeout: 30000 },
    )
  } catch {
    /* 没中文语音就跳过 */
  }
} else {
  console.log('  (跳过 SAPI 合成：非 Windows 平台)')
}

const realKey = loadDeepSeekKey({})
if (fs.existsSync(wav) && realKey.key) {
  const r = await transcribe({ file: wav, apiKey: realKey.key })
  ok('转写：调用成功', r.ok === true, JSON.stringify(r))
  if (r.ok) {
    console.log('      识别到：' + r.text)
    ok('转写：内容对得上（含"后室/后世"与"第三关"）', /后[室世]/.test(r.text) && /第三关/.test(r.text), r.text)
    ok('转写：返回时长', Number(r.durationMs) > 1000, String(r.durationMs))
  }
} else {
  console.log('  (跳过真实转写：没有 wav 或没有 key)')
  ok('转写：没 key 时给明确原因', (await transcribe({ file: wav || 'x', apiKey: '' })).ok === false)
}

// ---------- 6. 错误路径 ----------
const noKey = await transcribe({ file: wav || 'x', apiKey: '' })
ok('转写：没 key → 明确报错而不是崩', noKey.ok === false && /key/i.test(noKey.reason), noKey.reason)
const badFile = await transcribe({ file: path.join(tmp, 'nope.wav'), apiKey: 'sk-x' })
ok('转写：文件不存在 → 报错', badFile.ok === false && /不存在/.test(badFile.reason), badFile.reason)
// 跨平台：用 node 自己当"本地识别命令"，不依赖 powershell
const local = await transcribeLocal({
  file: 'x.wav',
  command: `"${process.execPath}" -e "console.log('本地结果')"`,
})
ok('本地保底：能取到 stdout 第一行', local.ok === true && local.text === '本地结果', JSON.stringify(local))
const noLocal = await transcribeLocal({ file: 'x.wav', command: '' })
ok('本地保底：没配命令时报错不崩', noLocal.ok === false)

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\nP32 ${fail === 0 ? 'OK' : 'FAIL'}  pass=${pass} fail=${fail}`)
process.exit(fail === 0 ? 0 : 1)
