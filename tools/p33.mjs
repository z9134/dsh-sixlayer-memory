/** p33：桌宠记忆桥（recall 拼 system / 未命中返回 undefined / 注册轮询与清理） */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import MemoryStore from '../lib/memory/store.js'
import { PET_SERVICE, PROVIDER_ID, createRecall, registerPetMemory } from '../lib/memory/pet-bridge.js'

let pass = 0
let fail = 0
function ok(name, cond, extra = '') {
  if (cond) { pass += 1; console.log('  ok  ' + name) } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')) }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p33-'))
const store = new MemoryStore({ dataDir: dir }).open()
store.write({ content: '主人喜欢喝冰美式，不加糖。', layer: 'L2', sourceChannel: 'user' })
store.write({ content: '主人打游戏卡在逃离后室第三关，发电机那关。', layer: 'L2', sourceChannel: 'user' })
store.write({ content: '主人每天下午三点左右会犯困。', layer: 'L4', sourceChannel: 'user' })

const logs = []
const recall = createRecall({ store, logger: (m) => logs.push(m) })

// ---------- 1. 命中：把摘要拼进 system ----------
const r1 = await recall({ petId: 'main', system: '你是鲸鱼娘。', userText: '后室那个游戏我该怎么打' })
ok('命中：返回 system', typeof r1?.system === 'string', JSON.stringify(r1))
ok('命中：保留了原 system 开头', r1?.system?.startsWith('你是鲸鱼娘。'), r1?.system?.slice(0, 20))
ok('命中：带上记忆块标题', r1?.system?.includes('你记得和主人有关的事'), r1?.system?.slice(-80))
ok('命中：提到后室那条', r1?.system?.includes('后室') || r1?.system?.includes('发电机'), r1?.system?.slice(-120))
ok('命中：不动 history / userText', r1 && r1.history === undefined && r1.userText === undefined, JSON.stringify(Object.keys(r1 ?? {})))

// ---------- 2. 没命中 / 太短 ----------
const r2 = await recall({ petId: 'main', system: 's', userText: '量子色动力学的重整化群方程' })
ok('没命中：返回 undefined', r2 === undefined, JSON.stringify(r2))
const r3 = await recall({ petId: 'main', system: 's', userText: '嗯' })
ok('太短：直接跳过', r3 === undefined)
const r4 = await recall({})
ok('空参数：不炸', r4 === undefined)

// ---------- 3. 统计 ----------
const st = recall.stats()
ok('统计：累计调用次数', st.calls >= 4, JSON.stringify(st))
ok('统计：命中条数 > 0', st.hits > 0, JSON.stringify(st))

// ---------- 4. 长度上限 ----------
const long = createRecall({ store, maxChars: 30 })
const r5 = await long({ petId: 'main', system: 's', userText: '主人 后室 游戏' })
ok('上限：超过 maxChars 会截断并加省略号', r5?.system?.includes('…'), (r5?.system ?? '').slice(-40))

// ---------- 5. store 抛错时静默 ----------
const broken = createRecall({
  store: { search() { throw new Error('boom') } },
  logger: () => {},
})
const r6 = await broken({ petId: 'main', system: 's', userText: '随便问问什么' })
ok('检索异常：返回 undefined 不抛', r6 === undefined)

// ---------- 6. 注册：服务不存在时轮询，出现后注册成功 ----------
let registered = null
const fakeCtx = {
  get(name) {
    if (name !== PET_SERVICE) return undefined
    return fakeCtx.__api
  },
}
fakeCtx.__api = undefined
const bridge = registerPetMemory({ ctx: fakeCtx, recall, logger: () => {}, pollMs: 50, maxWaitMs: 2000 })
ok('注册：服务不在时先报未注册', bridge.ok === false && bridge.status().state === 'pending', JSON.stringify(bridge.status()))
fakeCtx.__api = { memory: { register(def) { registered = def; return () => { registered = null } } } }
await sleep(300)
ok('注册：服务出现后自动注册', bridge.ok === true && registered?.id === PROVIDER_ID, JSON.stringify(bridge.status()))
ok('注册：拿到的 recall 可用', typeof registered?.recall === 'function')
const r7 = await registered.recall({ petId: 'main', system: 'sys', userText: '冰美式' })
ok('注册：通过服务调用 recall 能返回 system', typeof r7?.system === 'string', JSON.stringify(r7))
bridge.stop()
ok('注册：stop 之后注销', bridge.ok === false && bridge.status().state === 'stopped')

// ---------- 7. 服务始终不存在 ----------
const bridge2 = registerPetMemory({ ctx: { get: () => undefined }, recall, logger: () => {}, pollMs: 50, maxWaitMs: 300 })
await sleep(600)
ok('注册：始终没有服务 → unavailable', bridge2.status().state === 'unavailable', JSON.stringify(bridge2.status()))
bridge2.stop()

// ---------- 8. capture：只收"像长期约定"的话 ----------
import { createCapture } from '../lib/memory/pet-bridge.js'
import { extractCandidates } from '../lib/memory/lifecycle.js'

const cap = createCapture({ store, extractCandidates, logger: () => {} })
await cap({ petId: 'main', userText: '记住：我打游戏不能超过晚上十二点，熬夜第二天没精神。' })
await cap({ petId: 'main', userText: '哈哈哈哈你太可爱了吧' })
await cap({ petId: 'main', userText: '嗯' })
const pend = store.pendingReview(20)
const capRows = pend.filter((r) => (r.reason ?? '').length >= 0 && String(r.summary ?? '').includes('十二点'))
ok('capture：约定句进待审', capRows.length === 1, JSON.stringify(pend.map((r) => r.summary)))
ok('capture：闲聊不写库', pend.every((r) => !String(r.summary ?? '').includes('可爱')), JSON.stringify(pend.map((r) => r.summary)))
ok('capture：写入计数只算真写进去的', cap.stats().writes === 1, JSON.stringify(cap.stats()))
ok('capture：进的是 pending（过闸门）', capRows[0]?.status === 'pending', capRows[0]?.status)

const capOff = createCapture({ store, extractCandidates, enabled: false })
await capOff({ petId: 'main', userText: '记住：我星期天要早起。' })
ok('capture：enabled=false 时一条不写', capOff.stats().writes === 0 && store.pendingReview(50).every((r) => !String(r.summary ?? '').includes('星期天')))

// ---------- 9. 地址发现 ----------
import { discoverPetBaseUrl, listeningPortsOf, resetPetBaseUrl } from '../lib/memory/pet-bridge.js'

const ports = await listeningPortsOf(process.pid)
ok('发现：查询本进程监听端口不抛错', Array.isArray(ports), JSON.stringify(ports))

resetPetBaseUrl()
const viaEnv = await discoverPetBaseUrl({ env: { DSH_WEB_URL: 'http://127.0.0.1:9999/x' }, pid: 0, logger: () => {} })
ok('发现：环境变量优先且归一成 origin', viaEnv === 'http://127.0.0.1:9999', viaEnv)

resetPetBaseUrl()
const none = await discoverPetBaseUrl({ env: {}, pid: 0, logger: () => {} })
ok('发现：什么都没找到时返回空串', none === '', none)
resetPetBaseUrl()

store.close()
fs.rmSync(dir, { recursive: true, force: true })
console.log(`\nP33 ${fail === 0 ? 'OK' : 'FAIL'}  pass=${pass} fail=${fail}`)
process.exit(fail === 0 ? 0 : 1)
