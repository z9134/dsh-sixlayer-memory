/**
 * bump-via-api.mjs —— 只走 api.github.com（raw.githubusercontent 在这台机器上时常连不上）。
 * 用法：node tools/bump-via-api.mjs 2.17.0
 */
import { readKeys } from './keys.mjs'

const TOKEN = process.env.GITHUB_TOKEN ?? readKeys().github
const VERSION = process.argv[2]
const UP = { owner: 'zhu1090093659', repo: 'dsh-community-plugins' }
const ME = 'z9134'
const FILE = 'community.json'
const PKG = 'dsh-sixlayer-memory'

if (!TOKEN) {
  console.error('没有 GitHub 令牌')
  process.exit(2)
}
if (!VERSION) {
  console.error('用法：node tools/bump-via-api.mjs <version>')
  process.exit(2)
}

const H = { authorization: `Bearer ${TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'bump', 'x-github-api-version': '2022-11-28' }
const API = 'https://api.github.com'

async function call(method, url, body) {
  const res = await fetch(API + url, {
    method,
    headers: { ...H, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    /* 非 JSON */
  }
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${json?.message ?? text.slice(0, 120)}`)
  return json
}

const forkFile = await call('GET', `/repos/${ME}/${UP.repo}/contents/${FILE}?ref=main`)
const entries = JSON.parse(Buffer.from(forkFile.content, 'base64').toString('utf8'))
const upFile = await call('GET', `/repos/${UP.owner}/${UP.repo}/contents/${FILE}?ref=main`)
const upstream = JSON.parse(Buffer.from(upFile.content, 'base64').toString('utf8'))

if (entries.length !== upstream.length) {
  throw new Error(`fork 与上游条目数不一致（${entries.length} vs ${upstream.length}），先同步 fork`)
}
const hit = entries.find((e) => e.id === PKG)
if (!hit) throw new Error('找不到条目')
if (hit.version === VERSION) {
  console.log('已经是', VERSION, '，无需改动')
  process.exit(0)
}
console.log('改前 version:', hit.version)
hit.version = VERSION
const next = JSON.stringify(entries, null, 2) + '\n'
const put = await call('PUT', `/repos/${ME}/${UP.repo}/contents/${FILE}`, {
  message: `chore(index): bump ${PKG} to ${VERSION}`,
  content: Buffer.from(next, 'utf8').toString('base64'),
  sha: forkFile.sha,
  branch: 'main',
})
console.log('已提交:', put.commit.sha.slice(0, 10), '| 新版本:', VERSION)
