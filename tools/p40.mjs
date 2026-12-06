/** p40：评测尺子本身要准（CER 算法 + 句子集完整性） */
import fs from 'node:fs'

let pass = 0
let fail = 0
function ok(name, cond, extra = '') {
  if (cond) { pass += 1; console.log('  ok  ' + name) } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')) }
}

// 从评测脚本里拿到 cer（它会顺带加载 sherpa，所以单独抽函数测）
const src = fs.readFileSync('tools/asr-eval.mjs', 'utf8')
const fnSrc = src.slice(src.indexOf('export function cer'), src.indexOf('function synth'))
const { cer } = await import('data:text/javascript,' + encodeURIComponent(fnSrc))

ok('CER：完全一致为 0', cer('帮我看一下后室第三关怎么走', '帮我看一下后室第三关怎么走') === 0)
ok('CER：忽略标点差异', cer('帮我看一下', '帮我看一下。') === 0, String(cer('帮我看一下', '帮我看一下。')))
ok('CER：一个字错 = 1/长度', Math.abs(cer('后室第三关', '后世第三关') - 1 / 5) < 1e-9, String(cer('后室第三关', '后世第三关')))
ok('CER：全错 = 1', cer('甲乙丙', '丁戊己') === 1)
ok('CER：多字（插入）也算错', Math.abs(cer('你好', '你好呀') - 1 / 2) < 1e-9, String(cer('你好', '你好呀')))
ok('CER：少字（删除）也算错', Math.abs(cer('你好呀', '你好') - 1 / 3) < 1e-9, String(cer('你好呀', '你好')))
ok('CER：空识别 = 1', cer('你好', '') === 1)
ok('CER：空参考且空识别 = 0', cer('', '') === 0)
ok('CER：结果在 0..1 之间', [cer('abc', 'xyz'), cer('一段话', '一段话'), cer('x', '')].every((v) => v >= 0 && v <= 1))

// 句子集
const set = JSON.parse(fs.readFileSync('tests/asr-set.json', 'utf8'))
ok('句子集：20 条', set.sentences.length === 20, String(set.sentences.length))
ok('句子集：每条有 id 与 text', set.sentences.every((s) => s.id && typeof s.text === 'string' && s.text.length >= 3))
const ids = set.sentences.map((s) => s.id)
ok('句子集：id 唯一', new Set(ids).size === ids.length)
ok('句子集：带一句含"后室"的（热词场景）', set.sentences.some((s) => /后室/.test(s.text)))
ok('句子集：带一句英文混排（SQLite）', set.sentences.some((s) => /SQLite/i.test(s.text)))

console.log(`\nP40 ${fail === 0 ? 'OK' : 'FAIL'}  pass=${pass} fail=${fail}`)
process.exit(fail === 0 ? 0 : 1)
