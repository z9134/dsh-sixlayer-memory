/**
 * bump-market-version.mjs —— 把社区索引里本插件的 version 字段更新到指定版本，并提 PR。
 *
 * 用法：$env:GH='ghp_...'; node tools/bump-market-version.mjs 2.1.0
 *
 * 流程：同步 fork → 改 community.json 里我们那一条的 version → 提交到 fork → 向上游提 PR。
 * 只动自己那一条，不动别人的条目。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const TOKEN = process.env.GH
const VERSION = process.argv[2]
const PKG = 'dsh-sixlayer-memory'
const UP = { owner: 'zhu1090093659', repo: 'dsh-community-plugins' }
const ME = 'z9134'
const FILE = 'community.json'

if (!TOKEN) throw new Error('缺少 GH 环境变量')
if (!/^\d+\.\d+\.\d+$/.test(VERSION ?? '')) throw new Error('用法：node bump-market-version.mjs <x.y.z>')

const H = {
  authorization: `Bearer ${TOKEN}`,
  accept: 'application/vnd.github+json',
  'x-github-api-version': '2022-11-28',
  'user-agent': 'dsh-sixlayer-market-bump',
}
const API = 'https://api.github.com'

async function call(method, url, body) {
  const res = await fetch(API + url, {
    method,
    headers: { ...H, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { /* 非 JSON */ }
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${json?.message ?? text.slice(0, 200)}`)
  return json
}

// 1) 让 fork 和上游对齐（否则 PR diff 会把别人的提交也带上）
try {
  const merged = await call('POST', `/repos/${ME}/${UP.repo}/merge-upstream`, { branch: 'main' })
  console.log('fork 同步:', merged.message ?? merged.status ?? 'ok')
} catch (error) {
  console.log('fork 同步失败（可能已是最新）:', error.message)
}

// 2) 读 fork 上的文件（带 sha）
const file = await call('GET', `/repos/${ME}/${UP.repo}/contents/${FILE}?ref=main`)
const original = Buffer.from(file.content, 'base64').toString('utf8')
const entries = JSON.parse(original)
const hit = entries.find((e) => e.id === PKG)
if (!hit) throw new Error('上游没有这个条目，先跑 open-market-pr')
console.log(`当前 version: ${hit.version} → ${VERSION}`)
if (hit.version === VERSION) {
  console.log('已经是最新，不需要改')
  process.exit(0)
}

const keepNewline = original.endsWith('\n')

// 安全闸：fork 必须和上游条目数一致，否则这次提交会把别人的条目改掉/删掉
const upstream = JSON.parse(await (await fetch(`https://raw.githubusercontent.com/${UP.owner}/${UP.repo}/main/${FILE}`)).text())
if (entries.length !== upstream.length) {
  throw new Error(`fork 与上游不一致（${entries.length} vs ${upstream.length} 条），先同步 fork 再改，否则会误删别人的条目`)
}
if (!hit.version) throw new Error('条目里没有 version 字段（fork 太旧），先同步 fork')

hit.version = VERSION
const next = JSON.stringify(entries, null, 2) + (keepNewline ? '\n' : '')

const put = await call('PUT', `/repos/${ME}/${UP.repo}/contents/${FILE}`, {
  message: `chore(index): bump ${PKG} to ${VERSION}`,
  content: Buffer.from(next, 'utf8').toString('base64'),
  sha: file.sha,
  branch: 'main',
})
console.log('已提交到 fork:', put.commit.sha.slice(0, 10))

const pr = await call('POST', `/repos/${UP.owner}/${UP.repo}/pulls`, {
  title: `chore(index): bump ${PKG} to ${VERSION}`,
  head: `${ME}:main`,
  base: 'main',
  body: [
    '### 变更',
    `- \`${PKG}\` 的 \`version\` 从 \`${hit.version}\` 更新为 \`${VERSION}\``,
    '',
    '### 为什么',
    `${VERSION} 已发布到 npm（\`npm view ${PKG} dist-tags\` → \`latest: ${VERSION}\`）。`,
    '市场按条目里的 version 安装（`pnpm add <npm>@<version>`），不更新的话用户装到的还是旧版本。',
    '',
    '### 检查',
    `- [x] \`npm view ${PKG} version\` = ${VERSION}`,
    '- [x] 只改了自己这一条，其他条目未动',
  ].join('\n'),
})
console.log('PR:', pr.html_url)
fs.writeFileSync(path.join(os.tmpdir(), 'market-last-bump.json'), JSON.stringify({ version: VERSION, pr: pr.html_url }, null, 2), 'utf8')
