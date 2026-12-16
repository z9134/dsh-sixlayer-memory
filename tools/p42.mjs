/** p42：安全边界回归（回落路由围栏 / 本地识别去 shell / QQ 白名单 fail-closed / 模型哈希校验） */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { checkRawRequest, readBodyLimited, isLoopbackAddress, isLoopbackHost, MAX_BODY_BYTES } from '../lib/memory/rpc-guard.js'
import { splitCommand } from '../lib/memory/asr.js'
import { QqOfficialBridge } from '../lib/memory/qq-official.js'
import { downloadModel } from '../lib/memory/setup.js'

let pass = 0
let fail = 0
function ok(name, cond, extra = '') {
  if (cond) {
    pass += 1
    console.log('  ok  ' + name)
  } else {
    fail += 1
    console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : ''))
  }
}

const base = { socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1:1234', 'content-type': 'application/json' } }
const code = (r) => (r.ok ? 'ok' : `${r.status}`)

// ---------- 1. 回环判断 ----------
ok('回环：127.0.0.1', isLoopbackAddress('127.0.0.1'))
ok('回环：::1', isLoopbackAddress('::1') && isLoopbackHost('[::1]:1234'))
ok('回环：::ffff:127.0.0.1', isLoopbackAddress('::ffff:127.0.0.1'))
ok('非回环：192.168.1.5', !isLoopbackAddress('192.168.1.5'))
ok('非回环 Host：evil.com', !isLoopbackHost('evil.com'))
ok('非回环 Host：127.0.0.1.evil.com', !isLoopbackHost('127.0.0.1.evil.com'))
ok('localhost:port', isLoopbackHost('localhost:8080'))

// ---------- 2. 请求围栏 ----------
ok('正常本机 JSON 请求放行', code(checkRawRequest(base)) === 'ok', JSON.stringify(checkRawRequest(base)))
ok('非回环来源 → 403', checkRawRequest({ ...base, socket: { remoteAddress: '192.168.1.20' } }).status === 403)
ok('Host 非回环（DNS rebinding）→ 403', checkRawRequest({ ...base, headers: { ...base.headers, host: 'evil.com' } }).status === 403)
ok('Host 127.0.0.1.evil.com → 403', checkRawRequest({ ...base, headers: { ...base.headers, host: '127.0.0.1.evil.com' } }).status === 403)
ok('Sec-Fetch-Site: cross-site → 403', checkRawRequest({ ...base, headers: { ...base.headers, 'sec-fetch-site': 'cross-site' } }).status === 403)
ok('Sec-Fetch-Site: same-origin 放行', checkRawRequest({ ...base, headers: { ...base.headers, 'sec-fetch-site': 'same-origin' } }).ok === true)
ok('Sec-Fetch-Site: none 放行', checkRawRequest({ ...base, headers: { ...base.headers, 'sec-fetch-site': 'none' } }).ok === true)
ok('Origin 跨域 → 403', checkRawRequest({ ...base, headers: { ...base.headers, origin: 'http://evil.com' } }).status === 403)
ok('Origin 同源 → 放行', checkRawRequest({ ...base, headers: { ...base.headers, origin: 'http://127.0.0.1:1234' } }).ok === true)
ok('content-type 表单 → 415', checkRawRequest({ ...base, headers: { ...base.headers, 'content-type': 'application/x-www-form-urlencoded' } }).status === 415)
ok('content-type 文本 → 415', checkRawRequest({ ...base, headers: { ...base.headers, 'content-type': 'text/plain' } }).status === 415)
ok('content-type 缺省（本机脚本）→ 放行', checkRawRequest({ ...base, headers: { host: '127.0.0.1:1234' } }).ok === true)
ok('IPv6 本机请求放行', checkRawRequest({ socket: { remoteAddress: '::1' }, headers: { host: '[::1]:1234', 'content-type': 'application/json' } }).ok === true)

// ---------- 3. 请求体上限 ----------
async function* gen(bytes) {
  yield Buffer.alloc(bytes)
}
const small = await readBodyLimited(gen(10))
ok('请求体：小载荷可读', small.ok === true && small.body.length === 10)
const big = await readBodyLimited(gen(MAX_BODY_BYTES + 1))
ok('请求体：超限拒绝', big.ok === false && /too large/.test(big.reason), JSON.stringify(big).slice(0, 80))

// ---------- 4. 本地识别命令：拆参数、不经 shell ----------
ok('splitCommand：引号内的空格保留', splitCommand('whisper --model "C:\\\\Program Files\\\\m.bin" --file {file}')[2] === 'C:\\\\Program Files\\\\m.bin')
ok('splitCommand：单引号', splitCommand("cli --x 'a b' {file}")[2] === 'a b')
ok('splitCommand：空串返回空数组', splitCommand('').length === 0)
const payload = splitCommand('echo hi; calc & whoami')[3]
ok('splitCommand：元字符不会被当命令分隔符执行（只是参数）', payload === ';' || payload === '&' || payload === 'calc', String(payload))

// ---------- 5. QQ 白名单 fail-closed ----------
const fakeStore = {}
const bridge = new QqOfficialBridge({
  store: fakeStore,
  config: { allowedOpenids: [], prefix: '/' },
  log: () => {},
  fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({}) }),
})
let replied = false
bridge._reply = async () => {
  replied = true
}
await bridge._handleMessage('GROUP_AT_MESSAGE_CREATE', { group_openid: 'g-1', content: '/查 天气' })
ok('QQ：白名单为空 → 不回复', replied === false)
ok('QQ：白名单为空 → 计入 ignored', bridge.stats.ignored === 1, JSON.stringify(bridge.stats))

const bridge2 = new QqOfficialBridge({
  store: fakeStore,
  config: { allowedOpenids: ['g-2'], prefix: '/' },
  log: () => {},
  fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({}) }),
})
let replied2 = false
bridge2._reply = async () => {
  replied2 = true
}
await bridge2._handleMessage('GROUP_AT_MESSAGE_CREATE', { group_openid: 'g-1', content: '/查 天气' })
ok('QQ：不在白名单 → 不回复', replied2 === false && bridge2.stats.ignored === 1)

// ---------- 6. 模型下载哈希校验 ----------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'p42-'))
fs.writeFileSync(path.join(tmp, 'f.bin'), Buffer.alloc(16, 7))
const bad = await downloadModel({ name: 'x', repo: 'http://127.0.0.1:1/none', files: [['f.bin', 16, '0'.repeat(64)]] }, tmp)
ok('哈希不符：判定失败', bad.ok === false && bad.results[0].shaOk === false, JSON.stringify(bad.results[0]).slice(0, 160))
ok('哈希不符：删掉坏文件', !fs.existsSync(path.join(tmp, 'f.bin')))
ok('模型清单：每个文件都带 sha256', (await import('../lib/memory/setup.js')).STREAM_MODEL.files.every((f) => /^[0-9a-f]{64}$/.test(f[2] || '')))

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\nP42 ${fail === 0 ? 'OK' : 'FAIL'}  pass=${pass} fail=${fail}`)
process.exit(fail === 0 ? 0 : 1)
