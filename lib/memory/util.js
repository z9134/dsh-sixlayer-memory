/**
 * util.js — 纯函数工具：ULID、哈希、时间、路径、JSON 读写。
 * 刻意不引任何第三方包：这个插件要在别人的 host 进程里跑，依赖越少越好。
 */
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

// ---------- 时间 ----------

/** 本地 ISO 时间（带时区偏移），用于人类阅读与审计。 */
export function nowIso() {
  const d = new Date()
  const pad = (n, w = 2) => String(n).padStart(w, '0')
  const off = -d.getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  const abs = Math.abs(off)
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  )
}

/** 稳定时间戳（UTC ISO），用于排序与哈希。 */
export function nowUtc() {
  return new Date().toISOString()
}

// ---------- ULID ----------

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
let lastTime = -1

/**
 * 单调 ULID：48 位毫秒时间（10 字符）+ 80 位随机（16 字符）= 26 字符，Crockford base32。
 * 同一毫秒内多次生成时把 80 位随机数整体 +1（BigInt 进位，跨字节正确），严格递增。
 *
 * 旧实现把 10 字节随机编码成 20 字符再 slice(0,26)，正好把单调计数器所在的尾部截掉了，
 * 且用 `=== 31` 判进位对 0..255 的字节是错的 —— 同毫秒连续写入会撞主键。
 */
const ULID_RAND_MAX = (1n << 80n) - 1n
let lastRand = 0n

function encodeBase32(value, chars) {
  let v = value
  let out = ''
  for (let i = 0; i < chars; i += 1) {
    out = CROCKFORD[Number(v & 31n)] + out
    v >>= 5n
  }
  return out
}

function random80() {
  let v = 0n
  for (const b of randomBytes(10)) v = (v << 8n) | BigInt(b)
  return v
}

export function ulid(seedTime = Date.now()) {
  const time = Math.max(Number(seedTime) || 0, lastTime)
  let rand
  if (time === lastTime) {
    rand = (lastRand + 1n) & ULID_RAND_MAX
    // 极端情况：同一毫秒内用尽 80 位随机（2^80 次），顺延到下一毫秒
    if (rand === 0n) lastTime = time + 1
    else lastTime = time
  } else {
    rand = random80()
    lastTime = time
  }
  lastRand = rand
  // 溢出顺延到下一毫秒时编码的是 lastTime（不是原来的 time）
  return encodeBase32(BigInt(lastTime), 10) + encodeBase32(rand, 16)
}

// ---------- 哈希 ----------

/** 规范化正文：去首尾空白、统一换行、折叠行尾空格。 */
export function normalizeContent(text) {
  return String(text)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .trim()
}

export function sha256(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex')
}

// ---------- 路径 ----------

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

export function writeJson(file, value) {
  ensureDir(path.dirname(file))
  const tmp = `${file}.tmp-${process.pid}`
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8')
  // Windows：目标文件正被另一个进程打开时 rename 会抛 EPERM/EBUSY（不是错误的写入，
  // 只是被占用）。重试几十毫秒即可；跨进程写审计时这个竞争真实存在。
  const sleeper = new Int32Array(new SharedArrayBuffer(4))
  let lastErr
  for (let i = 0; i < 40; i += 1) {
    try {
      fs.renameSync(tmp, file)
      return
    } catch (error) {
      lastErr = error
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(error?.code)) break
      Atomics.wait(sleeper, 0, 0, 15)
    }
  }
  try {
    fs.unlinkSync(tmp)
  } catch {
    /* 忽略 */
  }
  throw lastErr
}

// ---------- 数据分级 ----------

/** 凭证类特征：命中即判 S 级（方案 §10：密钥/凭证绝不进自动召回）。 */
const SENSITIVE_PATTERNS = [
  /(?:密码|口令|password|passwd|pwd)\s*[:=：是]\s*\S{3,}/i,
  /(?:api[_-]?key|token|secret|access[_-]?key)\s*[:=：]\s*\S{8,}/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /(?:ssh|vnc)\s*(?:口令|密码|password)?\s*[:=：]?\s*(?:root\/)?\S{6,}/i,
  /\bghp_[A-Za-z0-9]{20,}\b/,
  /\bsk-[A-Za-z0-9]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
]

export function looksSensitive(text) {
  const s = String(text)
  return SENSITIVE_PATTERNS.some((re) => re.test(s))
}
