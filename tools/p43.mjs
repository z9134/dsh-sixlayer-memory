/** p43：第三轮复审回归（安装规格白名单 / QQ 桥默认关闭 / 披露文案 / ulid 溢出编码） */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { isSafeSpec, isSafeNpmName, uninstallPart } from '../lib/parts/installer.js'
import { QqBridge, createQqBridge } from '../lib/memory/qq.js'
import { ulid } from '../lib/memory/util.js'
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

// ---------- 1. 安装规格白名单（整串锚定 + 拒绝 shell 元字符） ----------
const good = [
  'github:z9134/dsh-sixlayer-memory',
  'github:owner/repo.name',
  'https://github.com/z9134/dsh-sixlayer-memory',
  'http://example.com/pkg.tar.gz',
  'dsh-sixlayer-memory',
  'dsh-sixlayer-memory@2.21.0',
  '@scope/pkg',
  '@scope/pkg@1.2.3',
]
const bad = [
  'https://example.com/x&calc',
  'https://example.com/x|calc',
  'https://example.com/x;calc',
  'https://example.com/x"calc',
  'https://example.com/x^calc',
  'https://example.com/x%PATH%',
  'github:owner/repo&calc',
  'github:owner/repo$(calc)',
  'github:owner/repo name',
  'github:owner/repo\ncalc',
  'pkg&calc',
  'pkg>calc',
  'pkg`calc`',
  'pkg calc',
  '../evil',
  'https://user:pass@example.com/x',
  'https://example.com/../x',
  'git://github.com/a/b',
  '',
]
for (const s of good) ok('合法规格放行: ' + s, isSafeSpec(s) === true)
for (const s of bad) ok('非法规格拒绝: ' + JSON.stringify(s), isSafeSpec(s) === false)

// ---------- 2. QQ 桥默认关闭 ----------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p43-qq-'))
const fakeStore = { _dir: dir }
const b1 = createQqBridge({ store: fakeStore, config: {} })
ok('QQ：空配置默认不启用', b1.enabled === false, JSON.stringify(b1.status()))
const b2 = createQqBridge({ store: fakeStore, config: { enabled: true } })
ok('QQ：显式 enabled=true 且默认 wsUrl 才启用', b2.enabled === true)
const b3 = createQqBridge({ store: fakeStore, config: { enabled: 'yes' } })
ok('QQ：非布尔 true 不启用（=== true）', b3.enabled === false)
const b4 = createQqBridge({ store: fakeStore, config: { enabled: true, wsUrl: '' } })
ok('QQ：enabled=true 但没 wsUrl 不启用', b4.enabled === false)

// ---------- 3. ulid 同毫秒唯一 + 时间单调 ----------
const ids = new Set()
let prev = ''
let mono = true
for (let i = 0; i < 3000; i += 1) {
  const id = ulid(1700000000000)
  if (ids.has(id)) break
  ids.add(id)
  if (prev && id <= prev) mono = false
  prev = id
}
ok('ulid：3000 个同毫秒不重复', ids.size === 3000, String(ids.size))
ok('ulid：严格递增', mono === true)
const a = ulid(1700000000000)
const b = ulid(1700000001000)
ok('ulid：跨毫秒按时间排序', a < b && a.length === 26 && b.length === 26, `${a} < ${b}`)

// ---------- 4. 校验通过的已有文件跳过下载 ----------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'p43-sha-'))
const content = Buffer.alloc(64, 3)
fs.writeFileSync(path.join(tmp, 'ok.bin'), content)
const sha = createHash('sha256').update(content).digest('hex')
const skip = await downloadModel({ name: 'x', repo: 'http://127.0.0.1:1/none', files: [['ok.bin', 64, sha]] }, tmp)
ok('下载：字节数 + sha256 都匹配则跳过', skip.ok === true && skip.results[0].skipped === true, JSON.stringify(skip.results))

// ---------- 5. 披露文案 ----------
const zh = JSON.parse(fs.readFileSync('locale/zh.json', 'utf8')).meta.description
const en = JSON.parse(fs.readFileSync('locale/en.json', 'utf8')).meta.description
for (const [label, text] of [
  ['zh', zh],
  ['en', en],
]) {
  ok(`locale/${label}：提到零件安装器`, /零件安装器|parts installer/i.test(text), text.slice(0, 50))
  ok(`locale/${label}：提到 edge-tts 语音回复`, /edge-tts/i.test(text), '')
  ok(`locale/${label}：提到 QQ 桥（双向）`, /QQ/.test(text) && (label === 'zh' ? /双向/.test(text) : /two-way/i.test(text)), '')
  ok(`locale/${label}：不再声称"零外部依赖/数据不出本机"`, !(label === 'zh' ? /零外部依赖|数据不出本机/.test(text) : /Zero external dependencies/.test(text)), '')
}
const marketSrc = fs.readFileSync('tools/update-market-entry.mjs', 'utf8')
ok('市场文案：提到零件安装器', /零件安装器/.test(marketSrc) && /parts installer/.test(marketSrc))
ok('市场文案：提到 edge-tts 默认开启', /edge-tts/.test(marketSrc) && /默认开启/.test(marketSrc))
ok('市场文案：QQ 写成双向桥', /双向(.的)? QQ 机器人桥/.test(marketSrc) && /two-way QQ/i.test(marketSrc))

// ---------- 6. 卸载入口也过包名校验（12-20 复审阻塞项） ----------
ok('isSafeNpmName：pkg', isSafeNpmName('some-plugin') === true)
ok('isSafeNpmName：@scope/pkg', isSafeNpmName('@scope/pkg') === true)
ok('isSafeNpmName：pkg&calc 被拒', isSafeNpmName('pkg&calc') === false)
ok('isSafeNpmName：带空白被拒', isSafeNpmName('pkg x') === false)
ok('isSafeNpmName：带版本号被拒（卸载不该带 @version）', isSafeNpmName('pkg@1.0.0') === false)
ok('isSafeNpmName：github: 规格被拒', isSafeNpmName('github:a/b') === false)
ok('isSafeNpmName：https URL 被拒', isSafeNpmName('https://x.com/a') === false)

const unDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p43-un-'))
const unProf = path.join(unDir, 'profiles', 'desktop')
fs.mkdirSync(unProf, { recursive: true })
fs.writeFileSync(path.join(unProf, 'package.json'), JSON.stringify({ name: 'p', dependencies: {}, dsh: { profile: { bundles: [] } } }), 'utf8')
let unThrew = false
let unMsg = ''
try {
  await uninstallPart({ name: 'pkg&calc', profile: 'desktop', dshHome: unDir })
} catch (e) {
  unThrew = true
  unMsg = e.message
}
ok('卸载：pkg&calc 被拒绝（不调用 CLI）', unThrew && /不合法/.test(unMsg), unMsg)
let unThrew2 = false
try {
  await uninstallPart({ name: 'pkg;calc', profile: 'desktop', dshHome: unDir })
} catch {
  unThrew2 = true
}
ok('卸载：pkg;calc 被拒绝', unThrew2)
ok('卸载：被拒时没有改 profile 的 bundles', JSON.parse(fs.readFileSync(path.join(unProf, 'package.json'), 'utf8')).dsh.profile.bundles.length === 0)

fs.rmSync(unDir, { recursive: true, force: true })
fs.rmSync(dir, { recursive: true, force: true })
fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\nP43 ${fail === 0 ? 'OK' : 'FAIL'}  pass=${pass} fail=${fail}`)
process.exit(fail === 0 ? 0 : 1)
