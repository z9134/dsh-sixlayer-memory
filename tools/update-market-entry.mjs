/**
 * update-market-entry.mjs —— 更新市场索引里我们那一条的描述（同时保证 version 是最新）。
 * 只改自己这一条，改动前校验 fork 与上游条目数一致（两边都走 api.github.com）。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readKeys } from './keys.mjs'

const TOKEN = process.env.GH ?? process.env.GITHUB_TOKEN ?? readKeys().github
const PKG = 'dsh-sixlayer-memory'
const UP = { owner: 'zhu1090093659', repo: 'dsh-community-plugins' }
const ME = 'z9134'
const FILE = 'community.json'
const VERSION = process.argv[2] || ''

// 文案要如实：哪些通道会联网、默认开没开、哪个平台能用，都写进来
// 与合并后的上游 community.json 保持一致（2027-01-01 合并时维护者有补充：数据目录、asr key 复用说明）
const DESC_ZH =
  '会先审后记、带哈希链的本地记忆：每轮按你的话自动召回，写入先过闸门待审，凭证级内容不进检索。' +
  '另带按住说话（本地流式识别，可选 SenseVoice 终稿重解、截图、开口即打断；需另装 sherpa-onnx-node 运行时 + mem_setup 下载的本地模型）与桌宠联动。' +
  '记忆数据存本机（默认 ~/.dsh/memory-core-data，不随自定义 DSH_HOME 改变，可用 dataDir 或 DSH_MEMORY_DATA_DIR 指定）；' +
  '会联网的通道：云端 ASR 上传录音到 api.deepseek.com（需手动开启，未单独配 asr.apiKey 时复用宿主 DEEPSEEK_API_KEY）、' +
  'mem_setup 从 hf-mirror.com 下载模型（SHA-256 校验）、内置零件安装器访问 GitHub/npm 并调用 dsh plugin add/remove 改写 profile、' +
  'SMTP/飞书通知、双向 QQ 机器人桥（以上均可选），以及默认开启的 edge-tts 在线语音回复' +
  '（语音提问后 5 分钟内把回复文本发往微软 Edge TTS，可在面板「语音」页签关闭；语音朗读依赖 dsh-pet 的 @andresaya/edge-tts）。语音/截图/热键仅 Windows。'
const DESC_EN =
  'Local, auditable long-term memory with query-aware recall and a review gate for untrusted writes; credentials never enter recall. ' +
  'Ships hold-to-talk voice (offline streaming ASR, optional SenseVoice final pass, screenshots, barge-in; needs sherpa-onnx-node runtime plus local models fetched by mem_setup) and a desktop-pet bridge. ' +
  'Memory stays on disk (defaults to ~/.dsh/memory-core-data, not following a custom DSH_HOME unless dataDir or DSH_MEMORY_DATA_DIR is set). ' +
  'Network paths (all opt-in except spoken replies): cloud ASR uploads audio to api.deepseek.com (off by default; uploads using asr.apiKey or, if unset, the host\'s DEEPSEEK_API_KEY), ' +
  'mem_setup downloads models from hf-mirror.com (SHA-256 checked), the built-in parts installer reaches GitHub/npm and runs dsh plugin add/remove to edit the profile, ' +
  'SMTP/Feishu notifications, a two-way QQ bot bridge, and edge-tts online spoken replies, which are ON by default: ' +
  'within 5 minutes after a voice question the reply text is sent to Microsoft Edge TTS (turn off in the panel voice tab; playback relies on dsh-pet\'s @andresaya/edge-tts). Voice/screenshot/hotkey are Windows-only.'

const H = { authorization: `Bearer ${TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'upd', 'x-github-api-version': '2022-11-28' }
const API = 'https://api.github.com'

async function call(method, url, body) {
  const res = await fetch(API + url, { method, headers: { ...H, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    /* ignore */
  }
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${json?.message ?? text.slice(0, 160)}`)
  return json
}

const file = await call('GET', `/repos/${ME}/${UP.repo}/contents/${FILE}?ref=main`)
const original = Buffer.from(file.content, 'base64').toString('utf8')
const upFile = await call('GET', `/repos/${UP.owner}/${UP.repo}/contents/${FILE}?ref=main`)
const upstreamText = Buffer.from(upFile.content, 'base64').toString('utf8')
const upstream = JSON.parse(upstreamText)
const forkEntries = JSON.parse(original)
// 以“上游最新”为底稿改我们这一条：fork 落后于上游时顺手同步，PR 的 diff 就只剩我们这一条
const entries = upstream
const baseHasNewline = upstreamText.endsWith('\n')
if (forkEntries.length !== upstream.length) console.log(`fork(${forkEntries.length}) 落后上游(${upstream.length})，以最新上游为底稿`)

const hit = entries.find((e) => e.id === PKG)
if (!hit) throw new Error('上游找不到我们的条目（可能已被合并或删除）')
console.log('改前:', { version: hit.version, desc: String(hit.description).slice(0, 40) + '…' })
hit.description = DESC_ZH
hit.descriptionEn = DESC_EN
if (VERSION) hit.version = VERSION

const next = JSON.stringify(entries, null, 2) + (baseHasNewline ? '\n' : '')
const put = await call('PUT', `/repos/${ME}/${UP.repo}/contents/${FILE}`, {
  message: `chore(index): refresh ${PKG} entry (disclosure + version)${VERSION ? ` -> ${VERSION}` : ''}`,
  content: Buffer.from(next, 'utf8').toString('base64'),
  sha: file.sha,
  branch: 'main',
})
console.log('已提交:', put.commit.sha.slice(0, 10), '| version:', hit.version)
fs.writeFileSync(path.join(os.tmpdir(), 'market-entry-latest.json'), JSON.stringify(hit, null, 2), 'utf8')
