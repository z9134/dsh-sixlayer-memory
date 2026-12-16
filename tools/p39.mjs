/** p39：面板与宿主端点的契约 + 语音面板用到的数据流 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { correctText, loadTerms, saveTerms } from '../lib/memory/terms.js'
import { checkEnvironment } from '../lib/memory/setup.js'

let pass = 0
let fail = 0
function ok(name, cond, extra = '') {
  if (cond) { pass += 1; console.log('  ok  ' + name) } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')) }
}

const clientSrc = fs.readFileSync('lib/client.js', 'utf8')
const indexSrc = fs.readFileSync('lib/index.js', 'utf8')

// ---------- 1. 面板调用的端点，宿主必须都有 ----------
const clientEndpoints = [...new Set([...clientSrc.matchAll(/\.call\('([a-z][a-z0-9/-]*)'/g)].map((m) => m[1]))].sort()
const serverEndpoints = new Set([...indexSrc.matchAll(/endpoint === '([a-z][a-z0-9/-]*)'/g)].map((m) => m[1]))
console.log('  面板端点 ' + clientEndpoints.length + ' 个；宿主端点 ' + serverEndpoints.size + ' 个')
const missing = clientEndpoints.filter((e) => !serverEndpoints.has(e))
ok('面板用到的每个端点宿主都实现了', missing.length === 0, '缺：' + missing.join(', '))

// ---------- 2. 语音面板的关键端点都在 ----------
for (const ep of ['voice/status', 'voice/watch', 'voice/stop-speech', 'terms/list', 'terms/add', 'terms/remove', 'setup/check']) {
  ok('宿主实现了 ' + ep, serverEndpoints.has(ep))
}
ok('面板里有语音面板组件', /function VoicePanel\(/.test(clientSrc))
ok('面板里有"语音"页签', /setView\('voice'\)/.test(clientSrc) && /'语音'/.test(clientSrc))

// ---------- 3. 语音面板依赖的数据流 ----------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'p39-'))
saveTerms(tmp, ['逃离后室', '我的项目甲'])
const terms = loadTerms(tmp)
ok('词表：写入后能读回自定义词', terms.includes('我的项目甲'), JSON.stringify(terms))
ok('词表：内置词还在', terms.includes('后室'))
const c = correctText('帮我打开我的项目假', terms)
ok('词表：自定义词真的参与纠错', c.text.includes('我的项目甲'), c.text)
saveTerms(tmp, terms.filter((t) => t !== '我的项目甲'))
ok('词表：删掉就不再生效', !loadTerms(tmp).includes('我的项目甲'))

const env = checkEnvironment({ dataDir: path.join(os.tmpdir(), 'memcore-check-data') })
ok('体检：给面板的数据结构完整', Array.isArray(env.items) && typeof env.ok === 'boolean', JSON.stringify(env.items?.map((i) => i.id)))
ok('体检：每项都有 ok 与 label（面板要渲染）', env.items.every((i) => typeof i.ok === 'boolean' && i.label))

// ---------- 4. 版本号能对上（面板会显示） ----------
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
ok('宿主读自己的 package.json 拿版本', /package\.json/.test(indexSrc) && /version/.test(indexSrc))
ok('版本是语义化形式', /^\d+\.\d+\.\d+$/.test(pkg.version), pkg.version)

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\nP39 ${fail === 0 ? 'OK' : 'FAIL'}  pass=${pass} fail=${fail}`)
process.exit(fail === 0 ? 0 : 1)
