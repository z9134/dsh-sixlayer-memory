/**
 * update-market-entry.mjs —— 更新市场索引里我们那一条的描述（同时保证 version 是最新）。
 * 只改自己这一条，改动前校验 fork 与上游条目数一致。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const TOKEN = process.env.GH
const PKG = 'dsh-sixlayer-memory'
const UP = { owner: 'zhu1090093659', repo: 'dsh-community-plugins' }
const ME = 'z9134'
const FILE = 'community.json'
const VERSION = process.argv[2] || ''

const DESC_ZH =
  '会先审后记、带哈希链的本地记忆：每轮按你的话自动召回，写入先过闸门待审，凭证级内容永不外显。' +
  '另带按住说话（本地流式识别、边说边出字、自动带屏幕截图、开口即打断）与桌宠联动——数据不出本机。'
const DESC_EN =
  'Local, auditable long-term memory with query-aware recall and a review gate for untrusted writes. ' +
  'Also ships hold-to-talk voice (offline streaming ASR, live text, screenshot attached, barge-in) and a desktop-pet bridge.'

const H = { authorization: `Bearer ${TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'upd', 'x-github-api-version': '2022-11-28' }
const API = 'https://api.github.com'

async function call(method, url, body) {
  const res = await fetch(API + url, { method, headers: { ...H, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { /* ignore */ }
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${json?.message ?? text.slice(0, 160)}`)
  return json
}

const file = await call('GET', `/repos/${ME}/${UP.repo}/contents/${FILE}?ref=main`)
const original = Buffer.from(file.content, 'base64').toString('utf8')
const entries = JSON.parse(original)
const upstream = JSON.parse(await (await fetch(`https://raw.githubusercontent.com/${UP.owner}/${UP.repo}/main/${FILE}`)).text())
if (entries.length !== upstream.length) throw new Error(`fork 与上游不一致（${entries.length} vs ${upstream.length}），先同步`)

const hit = entries.find((e) => e.id === PKG)
if (!hit) throw new Error('找不到条目')
console.log('改前:', { version: hit.version, desc: String(hit.description).slice(0, 40) + '…' })
hit.description = DESC_ZH
hit.descriptionEn = DESC_EN
if (VERSION) hit.version = VERSION

const next = JSON.stringify(entries, null, 2) + (original.endsWith('\n') ? '\n' : '')
const put = await call('PUT', `/repos/${ME}/${UP.repo}/contents/${FILE}`, {
  message: `chore(index): refresh ${PKG} entry (voice + memory)${VERSION ? ` and bump to ${VERSION}` : ''}`,
  content: Buffer.from(next, 'utf8').toString('base64'),
  sha: file.sha,
  branch: 'main',
})
console.log('已提交:', put.commit.sha.slice(0, 10), '| version:', hit.version)
fs.writeFileSync(path.join(os.tmpdir(), 'market-entry-latest.json'), JSON.stringify(hit, null, 2), 'utf8')
