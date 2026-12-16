// P3 回归：通知兜底 / 季度优化单 / 月报发送链路。
// 不依赖作者本机数据目录：outbox 写在临时 dataDir 下；报告文件存在才校验内容。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { sendReport, sendMail, sendFeishu, loadNotifyConfig, notifyConfigPath, outboxDir } from '../lib/memory/notify.js'

let pass = 0
let fail = 0
function check(name, ok, detail = '') {
  if (ok) {
    pass++
    console.log('  PASS  ' + name)
  } else {
    fail++
    console.log('  FAIL  ' + name + (detail ? '  ' + detail : ''))
  }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'memcore-p3-'))

// 1. 没有任何通道配置时：SMTP 失败 → 飞书失败 → 本地 outbox 兜底（写在 dataDir 下）
const r = await sendReport({ subject: 'P3 自测', text: '这是一条兜底测试。' }, { dataDir: tmp })
check('兜底到 outbox', r.ok === true && r.channel === 'outbox', JSON.stringify(r))
check('三级都尝试过', r.attempts.length === 3, String(r.attempts.length))
check('outbox 文件真实存在', r.path && fs.existsSync(r.path), String(r.path))
check('outbox 在 dataDir/reports/outbox 下', Boolean(r.path) && path.normalize(r.path).startsWith(path.normalize(path.join(tmp, 'reports', 'outbox'))), String(r.path))
check('配置路径跟着 dataDir 走（不是写死的盘符）', notifyConfigPath(tmp) === path.join(tmp, 'meta', 'smtp.json') && outboxDir(tmp) === path.join(tmp, 'reports', 'outbox'))
check('没有 dataDir 时 loadNotifyConfig 返回空配置', JSON.stringify(loadNotifyConfig()) === '{}')

// 1.1 只有 config 没有 dataDir 时，也必须给 outboxDir，否则拒绝写当前工作目录
const noDir = await sendReport({ subject: 'x', text: 'y' }, { config: {} })
check('没有 dataDir 也没给 outboxDir 时不落盘（绝不往 cwd 盘符根写）', noDir.ok === false, JSON.stringify(noDir))

// 2. 配置不全时给出明确错误
let mailErr = ''
try {
  sendMail({ subject: 'x', text: 'y' }, {})
} catch (e) {
  mailErr = e.message
}
check('SMTP 配置不全时报错', mailErr.includes('配置不完整'), mailErr)

let feishuErr = ''
try {
  await sendFeishu({ subject: 'x', text: 'y' }, {})
} catch (e) {
  feishuErr = e.message
}
check('飞书无 webhook 时报错', feishuErr.includes('webhook'), feishuErr)

// 3. 季度优化单 / 月报文件（可选：本机有生成过才校验内容）
const dataDir = process.env.DSH_MEMORY_DATA_DIR || path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'memory-core-data')
const qmd = path.join(dataDir, 'reports', 'quarterly', '2026-Q4.md')
if (fs.existsSync(qmd)) {
  const text = fs.readFileSync(qmd, 'utf8')
  check('季度单写明不自动改参数', text.includes('不自动修改'))
  check('季度单含趋势表', text.includes('## 一、趋势'))
} else {
  console.log('  (跳过季度单内容校验：该 dataDir 下没有 ' + qmd + ')')
}
const mmd = path.join(dataDir, 'reports', 'monthly', '2026-10.md')
const mjson = path.join(dataDir, 'reports', 'monthly', '2026-10.json')
if (fs.existsSync(mmd) && fs.existsSync(mjson)) {
  check('月报 md 存在', true)
  check('月报 json 存在', true)
} else {
  console.log('  (跳过月报文件校验：该 dataDir 下没有 2026-10 月报)')
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\nP3 ${fail === 0 ? 'OK' : 'FAILED'}  pass=${pass} fail=${fail}`)
if (fail > 0) process.exitCode = 1
