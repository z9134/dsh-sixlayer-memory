/**
 * keys.mjs —— 唯一允许读密钥的地方。规则就三条：
 *
 * 1. **只有这里读文件**，别的脚本一律 `readKeys()`；
 * 2. **永不打印**：`describe()` 只报"有没有"，不报值；
 * 3. **输出兜底打码**：`redact()` 会把任何已知 token 替换成 `***`，
 *    `guardFail()` 用它包住异常信息，防止上次那种"报错把文件内容打印出来"再发生。
 *
 * 用法：
 *   node tools/keys.mjs            # 只看状态（不含值）
 *   node tools/keys.mjs where      # 看从哪个文件读到的
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** 允许放密钥文件的位置，按优先级。 */
export function keyFileCandidates(env = process.env) {
  const out = []
  if (env.DSH_KEYS_FILE) out.push(env.DSH_KEYS_FILE)
  if (env.USERPROFILE) out.push(path.join(env.USERPROFILE, 'Desktop', '记忆插件', '密钥.txt'))
  if (env.USERPROFILE) out.push(path.join(env.USERPROFILE, '.dsh', 'keys.txt'))
  if (env.HOME) out.push(path.join(env.HOME, '.dsh', 'keys.txt'))
  return [...new Set(out.filter(Boolean))]
}

const TOKEN_RE = /^(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|npm_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{16,})$/

/** 读 + 分类。返回的是值，调用方负责不外泄。 */
export function readKeys(env = process.env) {
  const out = { github: '', npm: '', deepseek: '', all: [], source: '' }
  const fromEnv = [env.GITHUB_TOKEN, env.GH_TOKEN, env.NPM_TOKEN, env.DEEPSEEK_API_KEY].filter(Boolean)
  if (fromEnv.length > 0) out.all.push(...fromEnv)
  for (const file of keyFileCandidates(env)) {
    let text = ''
    try {
      text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
    } catch {
      continue
    }
    out.source = file
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim()
      if (!line || line.startsWith('#')) continue
      out.all.push(line)
    }
    break
  }
  out.all = [...new Set(out.all)]
  for (const v of out.all) {
    if (!out.github && (v.startsWith('ghp_') || v.startsWith('github_pat_'))) out.github = v
    else if (!out.npm && v.startsWith('npm_')) out.npm = v
    else if (!out.deepseek && v.startsWith('sk-')) out.deepseek = v
  }
  return out
}

/** 只报状态，不报值——这个函数可以随便打印。 */
export function describe(keys = readKeys()) {
  const mask = (v) => (v ? `${v.slice(0, 3)}…${v.slice(-2)}（${v.length} 位）` : '（无）')
  return {
    source: keys.source || '（只从环境变量读到）',
    github: keys.github ? mask(keys.github) : '（无）',
    npm: keys.npm ? mask(keys.npm) : '（无）',
    deepseek: keys.deepseek ? mask(keys.deepseek) : '（无）',
    count: keys.all.length,
  }
}

/** 打码：把已知 token 全换成 ***。 */
export function redact(text, keys = null) {
  let s = String(text ?? '')
  const list = (keys?.all ?? readKeys().all).filter((v) => v && v.length >= 12)
  for (const v of list) {
    if (s.includes(v)) s = s.split(v).join('***')
  }
  // 兜底：即使不在已知清单里，长得像 token 的也打码
  s = s.replace(/\b(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|npm_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{16,})\b/g, '***')
  return s
}

/** 捕获异常并返回打码后的字符串（代替 print(error)）。 */
export function guardFail(error, keys = null) {
  const msg = error instanceof Error ? `${error.message}` : String(error)
  return redact(msg, keys)
}

/** 让 console.error / process.stderr 写的所有内容都过一遍打码。 */
export function installRedaction(keys = readKeys()) {
  const wrap = (fn) => (...args) => fn(...args.map((a) => (typeof a === 'string' ? redact(a, keys) : a)))
  console.error = wrap(console.error.bind(console))
  console.warn = wrap(console.warn.bind(console))
  return keys
}

if (process.argv[1] && process.argv[1].endsWith('keys.mjs')) {
  const keys = readKeys()
  const info = describe(keys)
  if (process.argv[2] === 'where') console.log(info.source)
  else {
    console.log('密钥状态（不含值）：')
    console.log('  来源：', info.source)
    console.log('  GitHub：', info.github)
    console.log('  npm：', info.npm)
    console.log('  DeepSeek：', info.deepseek)
    console.log('  条数：', info.count)
  }
}
