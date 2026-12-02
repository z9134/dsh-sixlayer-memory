/** p30：2.1 的两件事 —— 时间衰减排序 + 用户口径矛盾「以最新为准」 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import MemoryStore from '../lib/memory/store.js'
import { decayFactor, selectSnapshot } from '../lib/memory/inject.js'

let pass = 0
let fail = 0
function ok(name, cond, extra = '') {
  if (cond) { pass += 1; console.log('  ok  ' + name) } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')) }
}

const DAY = 86400_000
const NOW = Date.parse('2026-12-02T12:00:00+08:00')

// ---------- 1. 衰减系数 ----------
ok('衰减：刚写的 = 1', Math.abs(decayFactor(new Date(NOW).toISOString(), { halfLifeDays: 120, now: NOW }) - 1) < 1e-9)
ok('衰减：半个半衰期 ≈ 0.707', Math.abs(decayFactor(new Date(NOW - 60 * DAY).toISOString(), { halfLifeDays: 120, now: NOW }) - Math.SQRT1_2) < 1e-6)
ok('衰减：一个半衰期 = 0.5', Math.abs(decayFactor(new Date(NOW - 120 * DAY).toISOString(), { halfLifeDays: 120, now: NOW }) - 0.5) < 1e-9)
ok('衰减：有下限 0.15', decayFactor(new Date(NOW - 3650 * DAY).toISOString(), { halfLifeDays: 120, now: NOW }) === 0.15)
ok('衰减：关掉 = 1', decayFactor(new Date(NOW - 3650 * DAY).toISOString(), { halfLifeDays: 0, now: NOW }) === 1)
ok('衰减：坏时间不炸', decayFactor('not-a-date', { halfLifeDays: 120, now: NOW }) === 1)

// ---------- 2. 排序：同样 α，新的排前面 ----------
const d1 = fs.mkdtempSync(path.join(os.tmpdir(), 'p30-decay-'))
const s1 = new MemoryStore({ dataDir: d1 }).open()
const old = s1.write({ content: '老记忆：这是一条很久以前的结论，关于接口超时重试。', layer: 'L2', sourceChannel: 'user' })
const fresh = s1.write({ content: '新记忆：这是刚写下的结论，关于接口超时重试。', layer: 'L2', sourceChannel: 'user' })
s1.db.prepare('UPDATE records SET created_at = ? WHERE record_id = ?').run(new Date(NOW - 400 * DAY).toISOString(), old.record_id)
s1.db.prepare('UPDATE records SET created_at = ? WHERE record_id = ?').run(new Date(NOW).toISOString(), fresh.record_id)
s1.db.prepare('UPDATE records SET alpha = 0.9 WHERE record_id IN (?, ?)').run(old.record_id, fresh.record_id)

const snapOn = selectSnapshot(s1, { maxRecords: 2, decayHalfLifeDays: 120, now: NOW })
ok('排序：衰减开着时新的在前', snapOn[0]?.record_id === fresh.record_id, snapOn.map((r) => r.record_id).join(','))
ok('排序：老记录被压到后面', snapOn[1]?.record_id === old.record_id)
ok('排序：老记录的 rank 被衰减', snapOn[1].rank_score < snapOn[0].rank_score, `${snapOn[1].rank_score.toFixed(3)} vs ${snapOn[0].rank_score.toFixed(3)}`)

const snapOff = selectSnapshot(s1, { maxRecords: 2, decayHalfLifeDays: 0, now: NOW })
ok('排序：关掉衰减后仍可读到两条', snapOff.length === 2)
s1.close()
fs.rmSync(d1, { recursive: true, force: true })

// ---------- 3. 用户口径矛盾：以最新为准 ----------
const d2 = fs.mkdtempSync(path.join(os.tmpdir(), 'p30-sup-'))
const s2 = new MemoryStore({ dataDir: d2 }).open()
const a = s2.write({ content: '结论：允许关闭写前日志以提速，因为省事。', layer: 'L2', sourceChannel: 'user' })
const b = s2.write({ content: '结论：禁止关闭写前日志，因为会丢数据。', layer: 'L2', sourceChannel: 'user' })
ok('矛盾：检测到相反结论', b.contradiction === true, String(b.contradiction))
ok('矛盾：新记录直接生效', b.status === 'active', b.status)
ok('矛盾：旧记录被退役', b.superseded.includes(a.record_id), JSON.stringify(b.superseded))
ok('矛盾：旧记录状态是 superseded', s2.read(a.record_id).status === 'superseded')

const hits = s2.search({ query: '关闭写前日志', topK: 5 })
ok('检索：退役记录不再出现', hits.every((h) => h.record_id !== a.record_id), JSON.stringify(hits.map((h) => h.record_id)))

const snap2 = selectSnapshot(s2, { maxRecords: 5, now: NOW })
ok('注入：退役记录不进快照', snap2.every((r) => r.record_id !== a.record_id))

// ---------- 4. 自动采集的矛盾：仍然先审后入 ----------
const c = s2.write({ content: '结论：禁止关闭写前日志，抓取到的建议。', layer: 'L2', sourceChannel: 'tool' })
ok('自动通道：矛盾 → 待审', c.status === 'pending', c.status)
ok('自动通道：不退役既有记录', c.superseded.length === 0, JSON.stringify(c.superseded))

// ---------- 5. 冲突视图 ----------
const view = s2.conflicts(10)
ok('冲突视图：统计出 1 条退役', view.counts.superseded === 1, JSON.stringify(view.counts))
ok('冲突视图：退役条目带上取代者', view.superseded[0].conflict_of === b.record_id, JSON.stringify(view.superseded[0]))
ok('冲突视图：能说明取代者摘要', typeof view.superseded[0].successor_summary === 'string')

// ---------- 6. 显式关闭 supersede：复现「矛盾但要求不退役」 ----------
const d3 = fs.mkdtempSync(path.join(os.tmpdir(), 'p30-off-'))
const s3 = new MemoryStore({ dataDir: d3 }).open()
const keepA = s3.write({ content: '结论：允许关闭写前日志以提速，因为省事。', layer: 'L2', sourceChannel: 'user' })
const e = s3.write({ content: '结论：禁止关闭写前日志，因为会丢数据。', layer: 'L2', sourceChannel: 'user', supersede: false })
ok('supersede:false：矛盾仍被识别', e.contradiction === true, String(e.contradiction))
ok('supersede:false：不退役旧记录', e.superseded.length === 0 && s3.read(keepA.record_id).status === 'active', JSON.stringify(e.superseded))
ok('supersede:false：新记录回到待审', e.status === 'pending', e.status)
s3.close()
fs.rmSync(d3, { recursive: true, force: true })

s2.close()
fs.rmSync(d2, { recursive: true, force: true })
console.log(`\nP30 ${fail === 0 ? 'OK' : 'FAIL'}  pass=${pass} fail=${fail}`)
process.exit(fail === 0 ? 0 : 1)
