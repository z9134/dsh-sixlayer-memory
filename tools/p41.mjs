/** p41：宿主能力自检（DSH 0.3 兼容性护栏） */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { probeHost, summarize } from '../lib/memory/compat.js'
import { checkEnvironment, checkWithHost } from '../lib/memory/setup.js'

let pass = 0
let fail = 0
function ok(name, cond, extra = '') {
  if (cond) { pass += 1; console.log('  ok  ' + name) } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')) }
}

// ---------- 1. 完整的 ctx ----------
const full = {
  effect() {},
  provide() {},
  on() {},
  get(name) {
    if (name === 'webServer') return { register() {} }
    if (name === 'connection') return { call() {} }
    if (name === 'commands') return { register() {} }
    if (name === 'petApi7340') return { memory: { register() {} } }
    return null
  },
}
const r1 = probeHost(full, { factory: true })
ok('完整 ctx：整体 ok', r1.ok === true, summarize(r1))
ok('完整 ctx：核心项都在', ['ctx.effect', 'ctx.provide', 'ctx.on', 'webServer'].every((id) => r1.items.find((i) => i.id === id)?.ok))
ok('完整 ctx：可选的服务认出已挂载', ['connection', 'commands', 'pet', 'llm'].every((id) => r1.items.find((i) => i.id === id)?.ok))

// ---------- 2. 缺核心能力 ----------
const noWeb = { effect() {}, provide() {}, on() {}, get: () => null }
const r2 = probeHost(noWeb, {})
ok('缺 webServer：整体不 ok', r2.ok === false)
ok('缺 webServer：点名说缺它', summarize(r2).includes('webServer'), summarize(r2))
ok('缺 webServer：缺可选项不算致命', r2.items.filter((i) => !i.ok).map((i) => i.id).sort().join(',') === 'commands,connection,pet,webServer', r2.items.filter((i) => !i.ok).map((i) => i.id).join(','))

const nothing = probeHost({}, {})
ok('空 ctx：整体不 ok', nothing.ok === false)
ok('空 ctx：核心项全部点名', ['ctx.effect', 'ctx.provide', 'ctx.on', 'webServer'].every((id) => nothing.items.find((i) => i.id === id)?.ok === false))

// ---------- 3. ctx.get 抛异常也不能把插件带崩 ----------
const throwing = { effect() {}, provide() {}, on() {}, get() { throw new Error('boom') } }
let crashed = false
try {
  probeHost(throwing, {})
} catch {
  crashed = true
}
ok('ctx.get 抛异常时不崩', crashed === false)

// ---------- 4. engines 已放开到 0.4（当前宿主 0.4.0-rc.1 必须能装） ----------
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
ok('engines.dsh 允许 0.3', /<0\.4\.0|<0\.5\.0/.test(pkg.engines.dsh), pkg.engines.dsh)
ok('engines.dsh 允许当前宿主 0.4.0-rc.1', /<0\.5\.0-0/.test(pkg.engines.dsh), pkg.engines.dsh)
ok('engines.dsh 仍要求 0.2 起', />=0\.2\.0/.test(pkg.engines.dsh), pkg.engines.dsh)

// ---------- 5. 体检把宿主项并进去 ----------
const checkDir = path.join(os.tmpdir(), 'memcore-check-data')
const merged = checkWithHost({ dataDir: checkDir }, r1)
ok('合体体检：宿主项加了前缀', merged.items.some((i) => i.label.startsWith('宿主 · ')), JSON.stringify(merged.items.map((i) => i.id)))
const baseForMerge = checkEnvironment({ dataDir: checkDir })
ok('合体体检：整体 ok = 本机体检 ok 且宿主 ok（宿主齐全时等于本机结果）', merged.ok === (baseForMerge.ok && r1.ok), `merged=${merged.ok} base=${baseForMerge.ok} host=${r1.ok}`)
const mergedBad = checkWithHost({ dataDir: checkDir }, nothing)
ok('合体体检：宿主缺能力时整体不 ok', mergedBad.ok === false)

console.log(`\nP41 ${fail === 0 ? 'OK' : 'FAIL'}  pass=${pass} fail=${fail}`)
process.exit(fail === 0 ? 0 : 1)
