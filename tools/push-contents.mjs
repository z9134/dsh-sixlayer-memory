/** 用 Contents API 逐个提交改动文件（blob 端点被限流时的备用通道）。 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readKeys } from './keys.mjs'

const ROOT = process.env.REPO_ROOT ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OWNER = 'z9134'
const REPO = 'dsh-sixlayer-memory'
const TOKEN = process.env.GITHUB_TOKEN ?? readKeys().github
const API = 'https://api.github.com'
const H = { authorization: `Bearer ${TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'push2', 'x-github-api-version': '2022-11-28' }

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
    /* 忽略 */
  }
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${json?.message ?? text.slice(0, 150)}`)
  return json
}

const files = process.argv.slice(2)
if (files.length === 0) {
  // 自动模式：和远端 main 对比，找出真正变了的文件
  const { createHash } = await import('node:crypto')
  const { execFileSync } = await import('node:child_process')
  const head = await call('GET', `/repos/${OWNER}/${REPO}/git/refs/heads/main`)
  const tree = await call('GET', `/repos/${OWNER}/${REPO}/git/trees/${head.object.sha}?recursive=1`)
  const remote = new Map((tree.tree ?? []).filter((e) => e.type === 'blob').map((e) => [e.path, e.sha]))
  const tracked = execFileSync('git', ['-C', ROOT, 'ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean)
  for (const rel of tracked) {
    const relPath = rel.split(path.sep).join('/')
    const buf = fs.readFileSync(path.join(ROOT, rel))
    const sha = createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex')
    if (remote.get(relPath) !== sha) files.push(rel)
  }
  console.log('自动比对：待同步', files.length, '个文件')
}
if (files.length === 0) {
  console.log('远端已经是最新，无需提交。')
  process.exit(0)
}
let okCount = 0
for (const rel of files) {
  const abs = path.join(ROOT, rel)
  if (!fs.existsSync(abs)) {
    console.log('跳过（本地没有）:', rel)
    continue
  }
  const content = fs.readFileSync(abs).toString('base64')
  let sha
  try {
    const cur = await call('GET', `/repos/${OWNER}/${REPO}/contents/${encodeURI(rel)}?ref=main`)
    sha = cur.sha
  } catch {
    /* 远端没有这个文件 */
  }
  try {
    const r = await call('PUT', `/repos/${OWNER}/${REPO}/contents/${encodeURI(rel)}`, {
      message: `chore: sync ${rel}`,
      content,
      sha,
      branch: 'main',
    })
    console.log('✓', rel, '->', String(r.commit?.sha ?? '').slice(0, 8))
    okCount += 1
  } catch (error) {
    console.error('✗', rel, '->', error.message)
    break
  }
  await new Promise((r) => setTimeout(r, 1200))
}
console.log(`完成 ${okCount}/${files.length}`)
