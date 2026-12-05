/** p34：口播文本清洗（把回答变成能念的句子） */
import { speakable } from '../lib/memory/tts.js'

let pass = 0
let fail = 0
function ok(name, cond, extra = '') {
  if (cond) { pass += 1; console.log('  ok  ' + name) } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')) }
}

const a = speakable('## 结论\n\n先找三个电闸，全开之后回中央开门。')
ok('丢掉标题行', !a.includes('##') && a.startsWith('先找三个电闸'), a)

const b = speakable('看这段代码：\n```js\nconsole.log(1)\n```\n然后重启。')
ok('丢掉代码围栏那几行', !b.includes('```'), b)

const c = speakable('见 [文档](https://example.com/x)')
ok('链接只留文字 + URL 念作"链接"', c.includes('文档') && !c.includes('https://'), c)

const d = speakable('- 第一点\n- 第二点\n- 第三点')
ok('列表项去掉横杠', !d.includes('-') && d.includes('第一点'), d)

const e = speakable('**加粗**和_斜体_都要去掉标记')
ok('去掉强调标记', !e.includes('**') && !e.includes('_'), e)

const f = speakable('一'.repeat(300), { maxChars: 50 })
ok('超长会截断', f.length <= 52, `${f.length} 字`)

const g = speakable('短句一。短句二。短句三。'.repeat(10), { maxChars: 30 })
ok('截断尽量落在句号上', g.endsWith('…') && g.slice(0, -1).endsWith('。'), JSON.stringify(g.slice(-12)))

const h = speakable('')
ok('空输入返回空串', h === '')

const i = speakable(undefined)
ok('undefined 不炸', i === '')

const j = speakable('表格 | 列一 | 列二\n|---|----|\n| a | b |')
ok('表格竖线被清掉', !j.includes('|') && !j.includes('---'), j)

const k = speakable('标题\n\n正文第一段。\n\n正文第二段。')
ok('多段用空格连起来（不换行）', !k.includes('\n'), JSON.stringify(k))

console.log(`\nP34 ${fail === 0 ? 'OK' : 'FAIL'}  pass=${pass} fail=${fail}`)
process.exit(fail === 0 ? 0 : 1)
