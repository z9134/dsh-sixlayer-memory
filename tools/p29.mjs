/** p29：多个进程同时写审计，哈希链不能断 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { Recorder } from '../lib/memory/recorder.js'

let pass = 0
let fail = 0
function ok(name, cond, extra = '') {
  if (cond) { pass += 1; console.log('  ok  ' + name) } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')) }
}

const sha = (s) => createHash('sha256').update(s, 'utf8').digest('hex')

/** 复算整条链，返回第一个断点（没有就 null）。 */
function firstBreak(dir) {
  const files = fs.readdirSync(dir).filter((f) => /^audit-\d{6}\.jsonl$/.test(f)).sort()
  let prev = 'GENESIS'
  let seq = 1
  for (const f of files) {
    const lines = fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter((x) => x.trim())
    for (let i = 0; i < lines.length; i += 1) {
      let row
      try { row = JSON.parse(lines[i]) } catch { return { file: f, line: i + 1, why: 'unparsable' } }
      const calc = sha(`${row.prev}|${JSON.stringify(row.payload)}`)
      if (calc !== row.hash) return { file: f, line: i + 1, why: 'hash-mismatch' }
      if (row.payload.seq !== seq) return { file: f, line: i + 1, why: `seq ${row.payload.seq} != ${seq}` }
      if (i > 0 && row.prev !== prev) return { file: f, line: i + 1, why: 'prev-link-mismatch' }
      prev = row.hash
      seq += 1
    }
  }
  return null
}

// ---------- 1. 单进程：正常写，链完整 ----------
const d1 = fs.mkdtempSync(path.join(os.tmpdir(), 'rec-1p-'))
const r = new Recorder({ dir: d1 }).open()
for (let i = 0; i < 20; i += 1) r.record({ op: 'test', i })
ok('单进程：20 条链完整', firstBreak(d1) === null, JSON.stringify(firstBreak(d1)))
ok('单进程：seq 连续到 20', r.state.seq === 20, String(r.state.seq))
ok('单进程：verify 通过', r.verify({ deep: true }).ok === true)

// ---------- 2. 两个进程交替写：不能撞 seq ----------
const d2 = fs.mkdtempSync(path.join(os.tmpdir(), 'rec-2p-'))
const child = path.join(d2, 'worker.mjs')
fs.writeFileSync(child, `
import { Recorder } from ${JSON.stringify(new URL('../lib/memory/recorder.js', import.meta.url).href)}
const r = new Recorder({ dir: process.argv[2] }).open()
for (let i = 0; i < 40; i += 1) r.record({ op: 'test', who: process.argv[3], i })
`, 'utf8')

const run = (who) =>
  execFileSync(process.execPath, [child, d2, who], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

const procs = ['A', 'B', 'C'].map((who) => spawnWorker(who, run))
function spawnWorker(who, fn) {
  // 用子进程异步并发：这里用同步 exec 会串行，所以要手动起三个
  return import('node:child_process').then(({ spawn }) => {
    return new Promise((resolve) => {
      const p = spawn(process.execPath, [child, d2, who], { stdio: ['ignore', 'ignore', 'pipe'] })
      let err = ''
      p.stderr.on('data', (c) => {
        err += String(c)
      })
      p.on('exit', (code) => resolve({ who, code, err }))
    })
  })
}

const results = await Promise.all(procs)
ok('并发：三个进程都退出 0', results.every((x) => x.code === 0), JSON.stringify(results.map((x) => ({ who: x.who, code: x.code, err: String(x.err || '').trim().slice(-300) }))))

const lines = fs.readdirSync(d2).filter((f) => /^audit-\d{6}\.jsonl$/.test(f))
  .flatMap((f) => fs.readFileSync(path.join(d2, f), 'utf8').split('\n').filter((x) => x.trim()))
ok('并发：120 条一条不少', lines.length === 120, String(lines.length))

const brk = firstBreak(d2)
ok('并发：链完整（无 seq 撞车 / 无断链）', brk === null, JSON.stringify(brk))

// ---------- 3. 陈旧锁能被抢占 ----------
const d3 = fs.mkdtempSync(path.join(os.tmpdir(), 'rec-lock-'))
const r3 = new Recorder({ dir: d3 }).open()
const lockFile = path.join(d3, '.lock')
fs.writeFileSync(lockFile, '99999')
const old = new Date(Date.now() - 60_000)
fs.utimesSync(lockFile, old, old)
r3.record({ op: 'test', after: 'stale-lock' })
ok('陈旧锁：能抢占继续写', r3.state.seq === 1 && !fs.existsSync(lockFile), String(r3.state.seq))

// ---------- 4. 另一进程写过之后，本进程要对齐 seq ----------
const d4 = fs.mkdtempSync(path.join(os.tmpdir(), 'rec-align-'))
const mine = new Recorder({ dir: d4 }).open()
const other = new Recorder({ dir: d4 }).open()
other.record({ op: 'test', from: 'other' })
other.record({ op: 'test', from: 'other' })
mine.record({ op: 'test', from: 'mine' })
ok('对齐：本进程接着别人的 seq 编号', mine.state.seq === 3, String(mine.state.seq))
ok('对齐：链仍然完整', firstBreak(d4) === null, JSON.stringify(firstBreak(d4)))

for (const d of [d1, d2, d3, d4]) fs.rmSync(d, { recursive: true, force: true })
console.log(`\nP29 ${fail === 0 ? 'OK' : 'FAIL'}  pass=${pass} fail=${fail}`)
process.exit(fail === 0 ? 0 : 1)
