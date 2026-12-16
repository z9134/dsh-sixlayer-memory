/** p35：持续看屏（滚动帧缓冲） —— 抓帧需要 ffmpeg；没有就只验启停逻辑 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ScreenWatcher } from '../lib/memory/watch.js'
import { resolveFfmpeg } from '../lib/memory/asr.js'

let pass = 0
let fail = 0
function ok(name, cond, extra = '') {
  if (cond) { pass += 1; console.log('  ok  ' + name) } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')) }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const ffmpegPath = resolveFfmpeg()
const canCapture = Boolean(ffmpegPath) && fs.existsSync(ffmpegPath)
if (!canCapture) console.log('  (跳过抓帧断言：这台机器没有 ffmpeg)')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p35-watch-'))
const w = new ScreenWatcher({ ffmpegPath: ffmpegPath || 'ffmpeg.exe', dir: path.join(dir, 'frames'), intervalMs: 600, keep: 4, width: 640 })

ok('初始：未激活', w.active === false)
ok('初始：recent 为空', w.recent(2).length === 0)

const start = w.start()
ok('启动：返回 ok', start.ok === true, JSON.stringify(start))
ok('启动：active', w.active === true)
ok('启动：重复启动不报错', w.start().already === true)

if (canCapture) {
  await sleep(3200)
  const st = w.status()
  ok('运行：攒到帧', st.frames >= 2, String(st.frames))
  ok('运行：不超过 keep 上限', st.frames <= 4, String(st.frames))
  ok('运行：时间跨度合理（>0）', st.spanMs > 0, String(st.spanMs))

  const recent2 = w.recent(2)
  ok('recent(2)：返回两张', recent2.length === 2, String(recent2.length))
  ok('recent(2)：按时间正序', recent2[0].at <= recent2[1].at, JSON.stringify(recent2.map((f) => f.at)))
  ok('recent(2)：文件确实存在', recent2.every((f) => fs.existsSync(f.file)), JSON.stringify(recent2.map((f) => f.file)))
  ok('recent(999)：被夹到 keep', w.recent(999).length <= 4, String(w.recent(999).length))
} else {
  await sleep(900)
  ok('运行：无 ffmpeg 时不崩，状态正常', w.status().frames === 0)
}

w.stop()
ok('停止：active=false', w.active === false)
ok('停止：缓冲清空', w.recent(2).length === 0)
ok('停止：目录里没残留', fs.readdirSync(path.join(dir, 'frames')).filter((f) => f.startsWith('watch-')).length === 0)
if (canCapture) ok('停止：统计保留（能看到跑过）', w.status().shots > 0, JSON.stringify(w.status()))

// 停止后还能再开
const restart = w.start()
ok('重启：可以再开', restart.ok === true && w.active === true)
await sleep(900)
w.stop()

fs.rmSync(dir, { recursive: true, force: true })
console.log(`\nP35 ${fail === 0 ? 'OK' : 'FAIL'}  pass=${pass} fail=${fail}`)
process.exit(fail === 0 ? 0 : 1)
