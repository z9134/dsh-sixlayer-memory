/**
 * pet-bridge.js —— 把六层记忆接到 dsh-pet 的"对话记忆提供者"上。
 *
 * dsh-pet 暴露了一个服务 `petApi7340`，里面有：
 *   memory.register({ id, recall, capture })
 * 它每轮对话前会调 `recall({ petId, system, history, userText })`，最多等 1500ms；
 * 我们能返回 `{ system }` 把"你记得关于主人的事"拼进它的系统提示。
 *
 * 设计上的三个克制：
 *  1. **只读不写**：默认只做 recall，不把桌宠闲聊灌进记忆库（否则一天能淹掉真记忆）；
 *  2. **超时内完成**：本地 FTS 检索是毫秒级，绝不拖住桌宠回复；
 *  3. **失败静默**：任何异常都返回 undefined，桌宠照常说话。
 *
 * @module memory/pet-bridge
 */
export const PET_SERVICE = 'petApi7340'
export const PROVIDER_ID = 'sixlayer'

/**
 * 造一个 recall 函数：查记忆库，命中的摘要拼成一段系统提示。
 * @param {{store:any, topK?:number, maxChars?:number, minQueryChars?:number, logger?:(m:string)=>void}} options
 */
export function createRecall({ store, topK = 3, maxChars = 600, minQueryChars = 2, logger = () => {} } = {}) {
  let calls = 0
  let hitsTotal = 0
  const recall = async ({ petId = '', system = '', userText = '' } = {}) => {
    calls += 1
    const query = String(userText ?? '').trim()
    if (query.length < minQueryChars) return undefined
    let rows = []
    try {
      rows = store.search({ query, topK }) ?? []
    } catch (error) {
      logger(`pet: 检索失败 ${error?.message ?? error}`)
      return undefined
    }
    const lines = rows
      .map((r) => String(r.summary ?? r.snippet ?? '').replace(/\s+/g, ' ').trim())
      .filter((s) => s.length >= 4)
    if (lines.length === 0) return undefined
    hitsTotal += lines.length
    let block = lines.map((s, i) => `${i + 1}. ${s}`).join('\n')
    if (block.length > maxChars) block = block.slice(0, maxChars) + '…'
    // 只动 system，不碰 history/userText —— 改那两样会让桌宠"自己说过什么"错乱
    const next = `${system}\n\n【你记得和主人有关的事（来自六层记忆库，按相关度排序）】\n${block}`
    logger(`pet: petId=${petId || '-'} query=${query.slice(0, 20)} 命中 ${lines.length} 条`)
    return { system: next }
  }
  recall.stats = () => ({ calls, hits: hitsTotal })
  return recall
}

/**
 * 造一个 capture 函数：把桌宠对话里"像长期约定"的话写进记忆库。
 *
 * 克制点：
 *  - 复用主链路的 `extractCandidates` 判据，不自己另发明一套（否则两边标准不一致）；
 *  - 通道固定 `tool` → 过闸门公理 → **pending 待审**，绝不直接进 active；
 *  - 默认关闭（`{ enabled:false }` 时不写），聊天量大的时候不会把库灌满。
 */
export function createCapture({ store, extractCandidates, enabled = true, logger = () => {}, tags = ['pet-capture'] } = {}) {
  let writes = 0
  const capture = async ({ petId = '', userText = '' } = {}) => {
    if (!enabled) return
    const text = String(userText ?? '').trim()
    if (text.length < 6) return
    let candidates = []
    try {
      candidates = extractCandidates ? extractCandidates(text, { minChars: 8, maxChars: 300, max: 2 }) : []
    } catch (error) {
      logger(`pet: 候选提取失败 ${error?.message ?? error}`)
      return
    }
    for (const candidate of candidates) {
      try {
        const r = store.write({
          content: candidate.content,
          layer: candidate.layer,
          sourceChannel: 'tool',
          origin: 'pet-chat',
          sessionId: `pet:${petId || 'main'}`,
          summary: candidate.content.slice(0, 120),
          tags,
        })
        if (r && !r.dedup && !r.skipped && r.status === 'pending') writes += 1
      } catch (error) {
        logger(`pet: 写入失败 ${error?.message ?? error}`)
      }
    }
  }
  capture.stats = () => ({ writes })
  return capture
}

/** 从 netstat 里挑出某个进程在 127.0.0.1 上监听的端口。 */
export async function listeningPortsOf(pid, { timeoutMs = 3000 } = {}) {
  const target = String(pid ?? '')
  if (!target) return []
  const { execFile } = await import('node:child_process')
  return new Promise((resolve) => {
    execFile('netstat', ['-ano', '-p', 'tcp'], { windowsHide: true, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
      if (error) {
        resolve([])
        return
      }
      const ports = new Set()
      for (const line of String(stdout).split(/\r?\n/)) {
        const parts = line.trim().split(/\s+/)
        if (parts.length < 5 || parts[3] !== 'LISTENING' || parts[4] !== target) continue
        const m = /^127\.0\.0\.1:(\d+)$/.exec(parts[1])
        if (m) ports.add(Number(m[1]))
      }
      resolve([...ports])
    })
  })
}

let cachedBase = ''
/**
 * 找出 DSH 自己的 HTTP 地址。宿主进程里不一定有 DSH_WEB_URL（它只给了终端），
 * 所以退一步：查本进程监听的端口，逐个探 `/dsh-pet-7340/state`，谁答应用谁。
 * @returns {Promise<string>} 例如 http://127.0.0.1:3052；找不到返回 ''
 */
export async function discoverPetBaseUrl({ pid = process.pid, env = process.env, logger = () => {} } = {}) {
  if (cachedBase) return cachedBase
  const fromEnv = String(env.DSH_WEB_URL ?? '').trim()
  if (fromEnv) {
    try {
      const u = new URL(fromEnv)
      cachedBase = `${u.protocol}//${u.host}`
      return cachedBase
    } catch {
      /* 忽略 */
    }
  }
  const ports = await listeningPortsOf(pid)
  for (const port of ports) {
    const base = `http://127.0.0.1:${port}`
    try {
      const res = await fetch(`${base}/dsh-pet-7340/state`, { signal: AbortSignal.timeout(800) })
      if (res.ok) {
        cachedBase = base
        logger(`pet: 自动发现 DSH 地址 ${base}（pid=${pid}，试了 ${ports.length} 个端口）`)
        return base
      }
    } catch {
      /* 换下一个端口 */
    }
  }
  logger(`pet: 没找到 DSH 地址（pid=${pid}，端口 ${ports.join(',') || '无'}）`)
  return ''
}

/** 测试或换端口时清缓存。 */
export function resetPetBaseUrl() {
  cachedBase = ''
}

/**
 * 跟桌宠聊天：dsh-pet 暴露了 `POST <base>/dsh-pet-7340/chat?pet=<id>&surface=any`，
 * 收 `{text}`，返回 `{ok, text, image?}`。这是"按一下直接跟桌宠说话"的落点。
 *
 * @returns {Promise<{ok:boolean, text?:string, image?:string, reason?:string}>}
 */
export async function sendPetChat(text, { baseUrl = '', petId = 'main', surface = 'any', attachment = null, timeoutMs = 120000 } = {}) {
  const say = String(text ?? '').trim()
  if (!say) return { ok: false, reason: '空消息' }
  const base = baseUrl || (await discoverPetBaseUrl())
  if (!base) return { ok: false, reason: '不知道 DSH 的地址' }
  const url = `${String(base).replace(/\/+$/, '')}/dsh-pet-7340/chat?pet=${encodeURIComponent(petId)}&surface=${encodeURIComponent(surface)}`
  const payload = { text: say }
  if (attachment && typeof attachment.data === 'string' && attachment.data) payload.attachment = attachment
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    })
    const body = await res.text()
    let json = null
    try {
      json = JSON.parse(body)
    } catch {
      /* 非 JSON */
    }
    if (!res.ok) return { ok: false, reason: `HTTP ${res.status}` }
    if (json && json.ok === false) return { ok: false, reason: `${json.reason ?? 'fail'}：${json.message ?? ''}` }
    return { ok: true, text: String(json?.text ?? ''), image: json?.image ? String(json.image) : '' }
  } catch (error) {
    return { ok: false, reason: `请求失败：${error?.message ?? error}` }
  }
}

/**
 * 尝试注册到 dsh-pet。宿主可能还没把服务挂上（插件加载顺序不定），所以：
 * 先立即试一次，没有就轮询，最多等 60 秒。
 * @returns {{ok:boolean, stop:Function, status:Function}}
 */
export function registerPetMemory({ ctx, recall, capture = null, providerId = PROVIDER_ID, logger = () => {}, pollMs = 2000, maxWaitMs = 60000 } = {}) {
  let dispose = null
  let stopped = false
  let attempts = 0
  let state = 'pending'
  let reason = ''

  const tryRegister = () => {
    if (dispose || stopped) return Boolean(dispose)
    attempts += 1
    let api = null
    try {
      api = ctx?.get?.(PET_SERVICE) ?? ctx?.[PET_SERVICE] ?? null
    } catch {
      api = null
    }
    const register = api?.memory?.register
    if (typeof register !== 'function') {
      return false
    }
    try {
      const def = { id: providerId, recall }
      if (typeof capture === 'function') def.capture = capture
      dispose = register.call(api.memory, def)
      state = 'registered'
      reason = ''
      logger(`pet: 已注册记忆提供者 ${providerId}`)
      return true
    } catch (error) {
      state = 'error'
      reason = error?.message ?? String(error)
      logger('pet: 注册失败 ' + reason)
      return false
    }
  }

  if (!tryRegister()) {
    const startedAt = Date.now()
    const timer = setInterval(() => {
      if (stopped || dispose) {
        clearInterval(timer)
        return
      }
      if (tryRegister()) {
        clearInterval(timer)
        return
      }
      if (Date.now() - startedAt > maxWaitMs) {
        clearInterval(timer)
        state = 'unavailable'
        reason = 'dsh-pet 没挂 petApi7340（没装或没启用）'
        logger('pet: ' + reason)
      }
    }, pollMs)
    timer.unref?.()
  }

  return {
    get ok() {
      return Boolean(dispose)
    },
    status: () => ({ provider: providerId, state, registered: Boolean(dispose), attempts, reason }),
    stop: () => {
      stopped = true
      try {
        dispose?.()
      } catch {
        /* 忽略 */
      }
      dispose = null
      state = 'stopped'
    },
  }
}
