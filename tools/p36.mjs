/** p36：热词纠错（不误伤、能改对、能增删） */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DEFAULT_TERMS, correctText, loadTerms, saveTerms, termsPath } from '../lib/memory/terms.js'

let pass = 0
let fail = 0
function ok(name, cond, extra = '') {
  if (cond) { pass += 1; console.log('  ok  ' + name) } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')) }
}

// ---------- 1. 该改的要改对 ----------
const a = correctText('帮我看一下后世第三关怎么走')
ok('长词优先：后世第三关 → 后室第三关', a.text.includes('后室第三关') && !a.text.includes('后世'), a.text)
ok('记录改动明细', a.fixes.length === 1 && a.fixes[0].to === '后室第三关', JSON.stringify(a.fixes))

const b = correctText('这个后世游戏太吓人了')
ok('单词：后世 → 后室', b.text === '这个后室游戏太吓人了', b.text)

const c = correctText('我想去后室第三章')
ok('同音字：第三章 → 第三关', c.text.includes('后室第三关'), c.text)

// ---------- 2. 不该改的一个字都不能改 ----------
const d = correctText('大肥鱼今天心情不错')
ok('正确的词不动', d.text === '大肥鱼今天心情不错' && d.fixes.length === 0, d.text)

const e = correctText('今天天气不错，我们去吃饭')
ok('无关句子不动', e.text === '今天天气不错，我们去吃饭' && e.fixes.length === 0, e.text)

const f = correctText('DeepSeek 很好用')
ok('英文术语不动', f.text === 'DeepSeek 很好用', f.text)

const g = correctText('后面那个东西')
ok('差太远的近似字不硬改', g.text === '后面那个东西', g.text)

// ---------- 3. 边界 ----------
ok('空串不炸', correctText('').text === '')
ok('undefined 不炸', correctText(undefined).text === '')
ok('空词表不炸', correctText('帮我看一下后世第三关', []).text === '帮我看一下后世第三关')

// ---------- 4. 词表增删 ----------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'p36-terms-'))
const base = loadTerms(tmp)
ok('默认：带上内置词', base.includes('后室') && base.includes('大肥鱼'), JSON.stringify(base.slice(0, 5)))
ok('默认：路径在 meta/terms.json', termsPath(tmp).endsWith(path.join('meta', 'terms.json')))

saveTerms(tmp, ['逃离后室', '我的项目甲'])
const withCustom = loadTerms(tmp)
ok('保存后能读回自定义词', withCustom.includes('我的项目甲'), JSON.stringify(withCustom))
ok('读回后仍包含内置词', withCustom.includes('后室'))
ok('去重生效', withCustom.filter((t) => t === '后室').length === 1)

saveTerms(tmp, [])
ok('清空自定义后只剩内置', loadTerms(tmp).length === DEFAULT_TERMS.length, String(loadTerms(tmp).length))

// 自定义词确实参与纠错
const h = correctText('打开我的项目假', ['我的项目甲'])
ok('自定义词参与纠错', h.text === '打开我的项目甲', h.text)

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\nP36 ${fail === 0 ? 'OK' : 'FAIL'}  pass=${pass} fail=${fail}`)
process.exit(fail === 0 ? 0 : 1)
