/**
 * compat.js —— 宿主能力自检。
 *
 * 为什么需要：插件依赖的是"宿主的形状"（服务名、钩子、消息构造器），
 * 而不是某个版本号。DSH 升到 0.3 时，如果某个服务改了名，最糟的情况是
 * **静默失效**：召回不跑了、面板不开、投递退回粘贴，但日志里看不出原因。
 *
 * 这个探针把所有"我依赖的宿主能力"逐个探一遍，缺哪个直接报名字，
 * 让不兼容变成"看得见的一条 diag"，而不是一个玄学 bug。
 *
 * @module memory/compat
 */

/**
 * @param {any} ctx cordis 上下文
 * @param {{factory?: boolean}} [extra] 外部已算好的信息（比如消息构造器是否可用）
 * @returns {{ok:boolean, items:Array<{id:string,label:string,ok:boolean,detail:string}>}}
 */
export function probeHost(ctx, extra = {}) {
  const items = []
  const add = (id, label, ok, detail = '') => items.push({ id, label, ok: Boolean(ok), detail })

  add('ctx.effect', '生命周期钩子 ctx.effect', typeof ctx?.effect === 'function')
  add('ctx.provide', '服务注册 ctx.provide', typeof ctx?.provide === 'function')
  add('ctx.on', '事件订阅 ctx.on', typeof ctx?.on === 'function')

  const get = (name) => {
    try {
      return typeof ctx?.get === 'function' ? ctx.get(name) : null
    } catch {
      return null
    }
  }

  const webServer = get('webServer')
  add('webServer', 'HTTP 路由 webServer.register', Boolean(webServer && typeof webServer.register === 'function'), webServer ? '已挂载' : '没拿到服务')

  const connection = get('connection')
  add('connection', 'RPC 通道 connection.call', Boolean(connection && typeof connection.call === 'function'), connection ? '已挂载' : '没拿到服务（会退回 webServer 原始路由）')

  const commands = get('commands')
  add('commands', '斜杠命令 commands.register', Boolean(commands && typeof commands.register === 'function'), commands ? '已挂载' : '没有也能用')

  const pet = get('petApi7340')
  add('pet', '桌宠接口 petApi7340', Boolean(pet && typeof pet.memory?.register === 'function'), pet ? '已挂载' : '没装 dsh-pet，跳过')

  if (extra.factory !== undefined) {
    add('llm', '消息构造器 createUserMessage', extra.factory, extra.factory ? '可解析' : '解析不到（用本机兜底构造器）')
  }

  // 这些是"有更好、没有也能降级"的项，不计入整体 ok
  const optional = new Set(['connection', 'commands', 'pet', 'llm'])
  const required = items.filter((i) => !optional.has(i.id))
  return { ok: required.every((i) => i.ok), items }
}

/** 一句话摘要，给 diag 用。 */
export function summarize(result) {
  const bad = result.items.filter((i) => !i.ok).map((i) => i.id)
  return result.ok ? `宿主能力齐全（${result.items.length} 项）` : `缺：${bad.join(', ') || '(无)'}`
}
