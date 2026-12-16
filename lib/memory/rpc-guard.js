/**
 * rpc-guard.js —— 回落路由（webServer.register('/memory-core')）的请求围栏。
 *
 * 为什么需要：0.2.x 的 connection 服务在本路由上不设防，而这里暴露了
 * parts/install、write、review 等高危动作。只要浏览器里任意一个网页能 POST 进来
 * （CSRF / DNS rebinding），就能替用户写记忆甚至装零件。
 *
 * 围栏四层：
 *   1. remoteAddress 必须是回环（本机进程）
 *   2. Host 头必须是回环主机名（防 DNS rebinding 把 evil.com 解析到 127.0.0.1）
 *   3. Sec-Fetch-Site（浏览器带）：只允许 same-origin / same-site / none；Origin（若有）必须同源
 *   4. content-type 必须是 application/json（跨站 fetch 带这个类型会触发预检，被挡住）
 * 另外 body 有大小上限，防止无界拼接把内存吃光。
 */

export const MAX_BODY_BYTES = 1024 * 1024 // 1 MB：RPC 载荷都很小
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

/** 解析 Host 头里的主机名（去掉端口与 IPv6 方括号的外层）。 */
export function hostNameOf(hostHeader) {
  const raw = String(hostHeader ?? '').trim().toLowerCase()
  if (!raw) return ''
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']')
    return end > 0 ? raw.slice(0, end + 1) : raw
  }
  const colon = raw.lastIndexOf(':')
  // 只有一个冒号才是 host:port；IPv6 裸地址没有端口
  return colon > 0 && raw.indexOf(':') === colon ? raw.slice(0, colon) : raw
}

export function isLoopbackHost(hostHeader) {
  const name = hostNameOf(hostHeader)
  if (!name) return false
  if (LOOPBACK_HOSTS.has(name)) return true
  // IPv6 回环的各种写法
  if (name === '::1' || name === '0:0:0:0:0:0:0:1') return true
  // 只接受纯 IPv4 回环字面量（127.x.y.z）；127.0.0.1.evil.com 这类不是回环
  return /^127(\.\d{1,3}){3}$/.test(name)
}

export function isLoopbackAddress(addr) {
  const a = String(addr ?? '').trim().toLowerCase()
  if (!a) return false
  if (a === '::1' || a === '0:0:0:0:0:0:0:1') return true
  if (a === '::ffff:127.0.0.1') return true
  if (a.startsWith('::ffff:127.')) return true
  return a.startsWith('127.')
}

/**
 * 检查一个进入的请求。返回 `{ok:true}` 或 `{ok:false, status, reason}`。
 * @param {{headers?: Record<string, any>, socket?: {remoteAddress?: string}}} req
 */
export function checkRawRequest(req) {
  const headers = req?.headers ?? {}
  const ip = req?.socket?.remoteAddress ?? req?.connection?.remoteAddress ?? ''
  if (!isLoopbackAddress(ip)) return { ok: false, status: 403, reason: 'forbidden: non-loopback remote address' }

  const host = headers.host
  if (!isLoopbackHost(host)) return { ok: false, status: 403, reason: 'forbidden: non-loopback Host' }

  const site = headers['sec-fetch-site']
  if (site !== undefined) {
    const s = String(site).toLowerCase()
    if (!['same-origin', 'same-site', 'none'].includes(s)) return { ok: false, status: 403, reason: 'forbidden: cross-site' }
  }

  const origin = headers.origin
  if (origin !== undefined && String(origin).trim() !== '') {
    try {
      const u = new URL(String(origin))
      if (u.host !== String(host)) return { ok: false, status: 403, reason: 'forbidden: origin mismatch' }
      if (!isLoopbackHost(u.host)) return { ok: false, status: 403, reason: 'forbidden: non-loopback origin' }
    } catch {
      return { ok: false, status: 403, reason: 'forbidden: bad origin' }
    }
  }

  const ct = String(headers['content-type'] ?? '').toLowerCase().trim()
  // 浏览器表单（CSRF 常用）一定会带 content-type；缺省只可能是本机脚本，放行
  if (ct !== '' && !ct.includes('application/json')) return { ok: false, status: 415, reason: 'unsupported media type: application/json required' }

  return { ok: true }
}

/** 读请求体，超过上限就中止并返回 null。 */
export async function readBodyLimited(req, maxBytes = MAX_BODY_BYTES) {
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buf.length
    if (size > maxBytes) return { ok: false, reason: 'payload too large' }
    chunks.push(buf)
  }
  return { ok: true, body: Buffer.concat(chunks).toString('utf8') }
}
