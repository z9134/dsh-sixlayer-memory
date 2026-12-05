import { HotkeyListener } from '../lib/memory/hotkey.js'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

console.log('启动前占用检查:')
const before = new HotkeyListener({ key: 'Alt+V', action: 'none' })
console.log('  当前状态(未启动):', before.state)

const l = new HotkeyListener({ key: 'Alt+V', action: 'none' })
const r = l.start()
console.log('start ->', JSON.stringify(r))
for (let i = 0; i < 30 && l.state !== 'ready' && l.state !== 'error'; i += 1) await sleep(300)
console.log('最终状态:', l.state, '| 错误:', l.lastError || '无')
l.stop()
