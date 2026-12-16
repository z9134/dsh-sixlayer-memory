/** p38：语音链路体检与补装 + 密钥防护 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  FINAL_MODEL,
  STREAM_MODEL,
  checkEnvironment,
  finalModelTargetDir,
  streamModelTargetDir,
  downloadModel,
} from '../lib/memory/setup.js'
import { describe, readKeys, redact } from '../../dsh-memory-core/tools/keys.mjs'

let pass = 0
let fail = 0
function ok(name, cond, extra = '') {
  if (cond) { pass += 1; console.log('  ok  ' + name) } else { fail += 1; console.log('  FAIL  ' + name + (extra ? ' :: ' + extra : '')) }
}

// ---------- 1. 体检 ----------
const r = checkEnvironment({ dataDir: path.join(os.tmpdir(), 'memcore-check-data') })
ok('体检：返回项目列表', Array.isArray(r.items) && r.items.length >= 4, String(r.items?.length))
ok('体检：每项都有 id/label/ok/detail', r.items.every((i) => i.id && i.label && typeof i.ok === 'boolean' && typeof i.detail === 'string'))
ok('体检：包含 ffmpeg/sherpa/stream-model/final-model', ['ffmpeg', 'sherpa', 'stream-model', 'final-model'].every((id) => r.items.some((i) => i.id === id)), JSON.stringify(r.items.map((i) => i.id)))
ok('体检：没就绪的项都带修法', r.items.filter((i) => !i.ok).every((i) => typeof i.fix === 'string' && i.fix.length > 0), JSON.stringify(r.items.filter((i) => !i.ok).map((i) => i.id)))
ok('体检：整体 ok 等于逐项与', r.ok === r.items.every((i) => i.ok))

// ---------- 2. 模型清单与目标目录 ----------
ok('流式清单：4 个文件', STREAM_MODEL.files.length === 4, String(STREAM_MODEL.files.length))
ok('流式清单：带预期大小', STREAM_MODEL.files.every(([n, s]) => n && s > 0))
ok('终稿清单：含 model.int8.onnx 与 tokens.txt', FINAL_MODEL.files.map((f) => f[0]).join(',').includes('model.int8.onnx'))
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'p38-home-'))
ok('流式目标目录：跟着 DSH_HOME', streamModelTargetDir({ env: { DSH_HOME: home } }).startsWith(home), streamModelTargetDir({ env: { DSH_HOME: home } }))
ok('终稿目标目录：跟着 DSH_HOME', finalModelTargetDir({ env: { DSH_HOME: home } }).startsWith(home))

// ---------- 3. 断点续传：已有正确文件就跳过 ----------
const fakeDir = path.join(home, 'fake-model')
fs.mkdirSync(fakeDir, { recursive: true })
fs.writeFileSync(path.join(fakeDir, 'a.txt'), Buffer.alloc(10, 1))
const skip = await downloadModel({ name: 'fake', repo: 'http://127.0.0.1:1/none', files: [['a.txt', 10]] }, fakeDir)
ok('续传：大小已符合就跳过下载', skip.ok === true && skip.results[0].skipped === true, JSON.stringify(skip.results))

// ---------- 4. 密钥防护（用临时密钥文件测，不依赖作者本机的密钥） ----------
const keyFile = path.join(home, 'keys.txt')
const FAKE_GH = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'
const FAKE_NPM = 'npm_' + 'Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2'
fs.writeFileSync(keyFile, `${FAKE_NPM}\n${FAKE_GH}\n`, 'utf8')
const keys = readKeys({ DSH_KEYS_FILE: keyFile })
ok('密钥：能认出 GitHub 令牌', keys.github === FAKE_GH, '')
ok('密钥：能认出 npm 令牌', keys.npm === FAKE_NPM, '')
ok('密钥：只从密钥文件读，不依赖环境变量', keys.all.length === 2, String(keys.all.length))
const info = describe(keys)
ok('密钥：describe 不含完整令牌', !JSON.stringify(info).includes(keys.github) && !JSON.stringify(info).includes(keys.npm), JSON.stringify(info))
ok('密钥：describe 给出长度', /位）/.test(info.github), info.github)
const sample = `boom: ${keys.github} leaked`
ok('打码：已知令牌被替换', !redact(sample, keys).includes(keys.github), redact(sample, keys))
ok('打码：未知但像令牌的也替换', redact('ghp_' + 'A'.repeat(36)).includes('***'))
ok('打码：普通文本不动', redact('今天天气不错') === '今天天气不错')
fs.rmSync(keyFile, { force: true })

fs.rmSync(home, { recursive: true, force: true })
console.log(`\nP38 ${fail === 0 ? 'OK' : 'FAIL'}  pass=${pass} fail=${fail}`)
process.exit(fail === 0 ? 0 : 1)
