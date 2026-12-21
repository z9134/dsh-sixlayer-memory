/** p31：全局热键（解析 + 真实注册 + 冲突检测） */
import { execFileSync } from 'node:child_process'
import { HotkeyListener, parseHotkey } from '../lib/memory/hotkey.js'

let pass = 0
let fail = 0
function ok(name, cond, extra = '') {
  if (cond) { pass += 1; console.log('  ok  ' + name) } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')) }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---------- 1. 解析 ----------
const a = parseHotkey('Alt+V')
ok('解析：Alt+V → mods 1 / vk 0x56', a.ok && a.mods === 1 && a.vk === 0x56 && a.label === 'Alt+V', JSON.stringify(a))
const b = parseHotkey('Ctrl+Shift+F9')
ok('解析：Ctrl+Shift+F9 → mods 6 / vk 0x78', b.ok && b.mods === 6 && b.vk === 0x78 && b.label === 'Ctrl+Shift+F9', JSON.stringify(b))
const c = parseHotkey('F8')
ok('解析：裸键 F8 被拒（会抢走正常输入）', c.ok === false && /修饰键/.test(c.reason), JSON.stringify(c))
const d = parseHotkey('V')
ok('解析：裸字母被拒', d.ok === false, JSON.stringify(d))
const e = parseHotkey('Alt+Space')
ok('解析：Alt+Space → vk 0x20', e.ok && e.vk === 0x20, JSON.stringify(e))
const f = parseHotkey('alt+v')
ok('解析：大小写不敏感', f.ok && f.label === 'Alt+V', JSON.stringify(f))
const g = parseHotkey('Ctrl+Alt+Shift+Win+F12')
ok('解析：四修饰键全叠 → mods 15', g.ok && g.mods === 15, JSON.stringify(g))
const h = parseHotkey('Alt+Q+Z')
ok('解析：中间键不是修饰键时报错', h.ok === false && /修饰键/.test(h.reason), JSON.stringify(h))
ok('解析：空串报错', parseHotkey('').ok === false)

// ---------- 2. 真实注册 + 按键 ----------
function pressCombo(mods, vk) {
  // 用 PowerShell 合成按键，避免依赖原生模块
  const keys = []
  if (mods & 2) keys.push(0x11) // Ctrl
  if (mods & 1) keys.push(0x12) // Alt
  if (mods & 4) keys.push(0x10) // Shift
  if (mods & 8) keys.push(0x5B) // Win
  const downs = [...keys, vk].map((k) => `[K]::keybd_event(${k},0,0,[UIntPtr]::Zero)`).join(';')
  const ups = [vk, ...[...keys].reverse()].map((k) => `[K]::keybd_event(${k},0,2,[UIntPtr]::Zero)`).join(';')
  const script = `
Add-Type @"
using System;using System.Runtime.InteropServices;
public class K { [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra); }
"@
${downs}; Start-Sleep -Milliseconds 60; ${ups}
`
  execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { windowsHide: true, timeout: 15000 })
}

/** 按住一段时间再松开（给 PTT 用例）。 */
function pressComboHold(mods, vk, holdMs) {
  const keys = []
  if (mods & 2) keys.push(0x11)
  if (mods & 1) keys.push(0x12)
  if (mods & 4) keys.push(0x10)
  if (mods & 8) keys.push(0x5B)
  const downs = [...keys, vk].map((k) => `[K]::keybd_event(${k},0,0,[UIntPtr]::Zero)`).join(';')
  const ups = [vk, ...[...keys].reverse()].map((k) => `[K]::keybd_event(${k},0,2,[UIntPtr]::Zero)`).join(';')
  const script = `
Add-Type @"
using System;using System.Runtime.InteropServices;
public class K { [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra); }
"@
${downs}; Start-Sleep -Milliseconds ${Number(holdMs) || 500}; ${ups}
`
  execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { windowsHide: true, timeout: 20000 })
}

// Windows 真机部分（powerShell 合成按键 + RegisterHotKey）只在 win32 跑；其他平台跳过，保留解析与配置测试
if (process.platform === 'win32') {
  const events = []
  const listener = new HotkeyListener({ key: 'Ctrl+Alt+Shift+F11', action: 'none', onEvent: (ev) => events.push(ev) })
const started = listener.start()
ok('启动：返回 ok', started.ok === true, JSON.stringify(started))

for (let i = 0; i < 40 && listener.state !== 'ready'; i += 1) await sleep(250)
ok('启动：进入 ready', listener.state === 'ready', `${listener.state} / ${listener.lastError}`)

if (listener.state === 'ready') {
  pressCombo(2 | 1 | 4, 0x7a) // Ctrl+Alt+Shift+F11
  for (let i = 0; i < 20 && listener.presses === 0; i += 1) await sleep(150)
  ok('按键：收到一次 press', listener.presses === 1, String(listener.presses))
  ok('按键：回调收到 press 事件', events.some((x) => x.type === 'press'), JSON.stringify(events.map((x) => x.type)))
}

// ---------- 3. 冲突 ----------
if (listener.state === 'ready') {
  const second = new HotkeyListener({ key: 'Ctrl+Alt+Shift+F11', action: 'none' })
  second.start()
  for (let i = 0; i < 30 && second.state !== 'error'; i += 1) await sleep(200)
  ok('冲突：同一个键第二次注册会被拒', second.state === 'error' && /占用/.test(second.lastError), `${second.state} / ${second.lastError}`)
  second.stop()
}

listener.stop()
ok('停止：状态变 stopped', listener.state === 'stopped', listener.state)
ok('状态：status() 字段齐全', ['hotkey', 'action', 'state', 'presses', 'error'].every((k) => k in listener.status()), JSON.stringify(listener.status()))

// ---------- 4. 非法热键不抛 ----------
const bad = new HotkeyListener({ key: 'V', action: 'none' })
const badStart = bad.start()
ok('非法热键：start 返回 ok:false 而不是抛异常', badStart.ok === false && Boolean(badStart.reason), JSON.stringify(badStart))

// ---------- 5. PTT（按住说话）：按下/松开两个事件 ----------
const pttEvents = []
const ptt = new HotkeyListener({ key: 'Ctrl+Alt+Shift+F10', action: 'none', mode: 'ptt', onEvent: (ev) => pttEvents.push(ev.type) })
const pttStart = ptt.start()
ok('PTT：启动', pttStart.ok === true, JSON.stringify(pttStart))
for (let i = 0; i < 40 && ptt.state !== 'ready'; i += 1) await sleep(250)
ok('PTT：进入 ready', ptt.state === 'ready', `${ptt.state} / ${ptt.lastError}`)
if (ptt.state === 'ready') {
  // 按住 600ms 再松开
  pressComboHold(2 | 1 | 4, 0x79, 600)
  for (let i = 0; i < 30 && pttEvents.length < 2; i += 1) await sleep(150)
  ok('PTT：收到 down 和 up', pttEvents.includes('down') && pttEvents.includes('up'), JSON.stringify(pttEvents))
  ok('PTT：down 在 up 之前', pttEvents.indexOf('down') < pttEvents.indexOf('up'), JSON.stringify(pttEvents))
}
ptt.stop()
} else {
  console.log('  (跳过真机热键测试：非 Windows 平台)')
}

// ---------- 6. 配置三层合并 ----------
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolveHotkeyConfig, saveHotkeyConfig, overridesPath } from '../lib/memory/hotkey.js'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'p31-cfg-'))
ok('配置：默认关闭', resolveHotkeyConfig({}, tmp).enabled === false)
ok('配置：默认键 Alt+V', resolveHotkeyConfig({}, tmp).key === 'Alt+V')
ok('配置：默认动作 dictation', resolveHotkeyConfig({}, tmp).action === 'dictation')

saveHotkeyConfig(tmp, { key: 'Ctrl+Shift+F9', enabled: true })
const after = resolveHotkeyConfig({}, tmp)
ok('配置：写入后能读回', after.key === 'Ctrl+Shift+F9' && after.enabled === true, JSON.stringify(after))
ok('配置：覆盖文件落在 meta/hotkey.json', fs.existsSync(overridesPath(tmp)) && overridesPath(tmp).endsWith(path.join('meta', 'hotkey.json')))

const cordisWins = resolveHotkeyConfig({ key: 'Alt+F2' }, tmp)
ok('配置：cordis 配置优先于覆盖文件', cordisWins.key === 'Alt+F2', JSON.stringify(cordisWins))
ok('配置：非法 action 归一到 dictation', resolveHotkeyConfig({ action: 'whatever' }, tmp).action === 'dictation')
fs.rmSync(tmp, { recursive: true, force: true })

console.log(`\nP31 ${fail === 0 ? 'OK' : 'FAIL'}  pass=${pass} fail=${fail}`)
process.exit(fail === 0 ? 0 : 1)
