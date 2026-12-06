/**
 * hotkey.js —— 全局热键：按一个键，唤起系统语音听写（Win+H）。
 *
 * 为什么不用 Electron 的 globalShortcut：插件跑在宿主进程里，拿不到 Electron 主进程；
 * 也不想为这个功能引原生模块。所以用一个 PowerShell 小进程注册系统热键
 * （RegisterHotKey + 线程消息循环），零依赖，Windows 原生。
 *
 * 设计取舍：
 *  - 热键冲突（被别的软件占了）要能**明确告诉用户**，不能静默失效；
 *  - 子进程死了要能**自动重拉**，但不能疯狂重启；
 *  - 全部失败也只是"热键不可用"，**绝不能影响记忆主流程**。
 *
 * @module memory/hotkey
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const HELPER = path.join(HERE, 'hotkey-helper.ps1')

/** 修饰键位（RegisterHotKey 的 fsModifiers）。 */
export const MOD = { alt: 1, ctrl: 2, control: 2, shift: 4, win: 8, meta: 8 }

export const DEFAULT_HOTKEY = 'Alt+V'

/**
 * 解析热键字符串：`Alt+V`、`Ctrl+Shift+F9`、`F8`、`Alt+Space`。
 * @param {string} spec
 * @returns {{ok:boolean, mods:number, key:string, vk:number, label:string, reason?:string}}
 */
export function parseHotkey(spec) {
  const raw = String(spec ?? '').trim()
  if (!raw) return { ok: false, mods: 0, key: '', vk: 0, label: '', reason: '空的热键' }
  const parts = raw.split('+').map((s) => s.trim()).filter(Boolean)
  if (parts.length === 0) return { ok: false, mods: 0, key: '', vk: 0, label: '', reason: '空的热键' }

  let mods = 0
  const names = []
  const last = parts[parts.length - 1]
  for (const p of parts.slice(0, -1)) {
    const m = MOD[p.toLowerCase()]
    if (!m) return { ok: false, mods: 0, key: '', vk: 0, label: '', reason: `不认识的修饰键：${p}` }
    mods |= m
    names.push(p.toLowerCase() === 'control' ? 'Ctrl' : p[0].toUpperCase() + p.slice(1).toLowerCase())
  }

  let key = last
  let vk = 0
  if (/^[A-Za-z]$/.test(key)) {
    vk = key.toUpperCase().charCodeAt(0)
  } else if (/^[0-9]$/.test(key)) {
    vk = key.charCodeAt(0)
  } else if (/^F([1-9]|1[0-9]|2[0-4])$/i.test(key)) {
    vk = 0x70 + (Number(key.slice(1)) - 1)
    key = key.toUpperCase()
  } else if (/^space$/i.test(key)) {
    vk = 0x20
    key = 'Space'
  } else if (/^enter$/i.test(key)) {
    vk = 0x0d
    key = 'Enter'
  } else {
    return { ok: false, mods: 0, key: '', vk: 0, label: '', reason: `不支持的按键：${key}` }
  }

  if (mods === 0) return { ok: false, mods: 0, key, vk, label: '', reason: '至少要带一个修饰键（Alt/Ctrl/Shift/Win），裸键会抢走正常打字' }
  return { ok: true, mods, key: key.toUpperCase(), vk, label: [...names, key.toUpperCase()].join('+') }
}

/**
 * 全局热键监听器。失败只记录、不抛给调用方。
 */
export class HotkeyListener {
  constructor({ key = DEFAULT_HOTKEY, action = 'dictation', mode = 'toggle', onEvent = null, logger = null } = {}) {
    this.spec = key
    this.action = action
    this.mode = mode === 'ptt' ? 'ptt' : 'toggle'
    this.onEvent = onEvent
    this.log = logger ?? (() => {})
    this.child = null
    this.state = 'idle' // idle | ready | error | stopped
    this.lastError = ''
    this.presses = 0
    this.restarts = 0
    this.stoppedByUs = false
    this.parsed = parseHotkey(key)
  }

  get available() {
    return this.parsed.ok
  }

  /** 启动。热键不合法或平台不对时返回 {ok:false, reason}，不抛。 */
  start() {
    if (process.platform !== 'win32') return { ok: false, reason: '全局热键目前只支持 Windows' }
    if (!this.parsed.ok) return { ok: false, reason: this.parsed.reason }
    if (!fs.existsSync(HELPER)) return { ok: false, reason: '找不到 hotkey-helper.ps1' }
    if (this.child) return { ok: true, already: true }
    this.stoppedByUs = false
    this._spawn()
    return { ok: true, hotkey: this.parsed.label, action: this.action }
  }

  /**
   * 异步清理别的进程留下的 helper（**不能同步执行**：execFileSync 会把宿主事件循环卡住十几秒，
   * 长按热键时会被反复调用，宿主表现为"卡死"然后被父进程杀掉 → 整个 App 重启）。
   */
  _cleanupOrphansAsync(onDone) {
    try {
      const me = String(process.pid)
      const cmd = [
        "Get-CimInstance Win32_Process -Filter \"name='powershell.exe'\"",
        `| Where-Object { $_.CommandLine -like '*hotkey-helper.ps1*' -and $_.CommandLine -notlike '*-OwnerPid ${me}*' }`,
        '| ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }',
      ].join(' ')
      const p = spawn('powershell.exe', ['-NoProfile', '-Command', cmd], { windowsHide: true, stdio: 'ignore' })
      p.on('error', () => onDone?.())
      p.on('exit', () => onDone?.())
      setTimeout(() => onDone?.(), 3000)
    } catch {
      onDone?.()
    }
  }

  _spawn() {
    let child
    try {
      child = spawn(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', HELPER, '-Key', this.parsed.key, '-Mods', String(this.parsed.mods), '-Action', this.action, '-OwnerPid', String(process.pid), '-Mode', this.mode],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
      )
    } catch (error) {
      this.state = 'error'
      this.lastError = error.message
      this.log(`热键启动失败：${error.message}`)
      return
    }
    this.child = child

    let buf = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      if (this.child !== child) return
      buf += chunk
      let i
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim()
        buf = buf.slice(i + 1)
        this._onLine(line)
      }
    })
    child.stderr.on('data', () => {})
    child.on('error', (error) => {
      if (this.child !== child) return
      this.state = 'error'
      this.lastError = error.message
    })
    child.on('exit', (code) => {
      // 老的子进程（被 stop 掉的）退出时不能改当前状态
      if (this.child !== child) return
      this.child = null
      if (this.stoppedByUs) {
        this.state = 'stopped'
        return
      }
      this.state = 'error'
      // REGFAIL / BADKEY 已经写了具体原因，别再被"进程退出"盖掉
      if (!this._fatalReason) this.lastError = `热键进程退出（code=${code}）`
      if (this.restarts < 5 && !this._fatalReason) {
        this.restarts += 1
        setTimeout(() => {
          if (!this.stoppedByUs && !this.child) this._spawn()
        }, 1000 * this.restarts)
      }
    })
  }

  _onLine(line) {
    if (line === 'READY') {
      this.state = 'ready'
      this.lastError = ''
      this._emit({ type: 'ready', hotkey: this.parsed.label })
    } else if (line === 'PRESS') {
      this.presses += 1
      this._emit({ type: 'press', hotkey: this.parsed.label, count: this.presses })
    } else if (line === 'DOWN') {
      this.presses += 1
      this._emit({ type: 'down', hotkey: this.parsed.label, count: this.presses })
    } else if (line === 'UP') {
      this._emit({ type: 'up', hotkey: this.parsed.label })
    } else if (line === 'REGFAIL') {
      this.state = 'error'
      this._fatalReason = `热键 ${this.parsed.label} 已被其它程序占用`
      this.lastError = this._fatalReason
      this._emit({ type: 'conflict', hotkey: this.parsed.label })
      // 只在"被占用"这条路上清一次孤儿进程，然后重试；清完还不行就认输，别死循环
      if (!this._retriedAfterCleanup) {
        this._retriedAfterCleanup = true
        this._cleanupOrphansAsync(() => {
          if (this.stoppedByUs) return
          this._fatalReason = ''
          this.lastError = ''
          this.state = 'idle'
          setTimeout(() => {
            if (!this.stoppedByUs && !this.child) this._spawn()
          }, 300)
        })
      }
    } else if (line === 'BADKEY') {
      this.state = 'error'
      this._fatalReason = '热键格式不支持'
      this.lastError = this._fatalReason
    }
  }

  _emit(event) {
    try {
      this.onEvent?.(event)
    } catch (error) {
      this.log(`热键回调出错：${error?.message ?? error}`)
    }
  }

  stop() {
    this.stoppedByUs = true
    const child = this.child
    this.child = null // 先置空：exit 回调看到 this.child !== child 就会跳过
    if (child) {
      try {
        child.kill()
      } catch {
        /* 已经没了 */
      }
    }
    this.state = 'stopped'
  }

  /**
   * 运行时改键/改动作：正在跑就重启，没跑就只更新配置。
   * @returns {{ok:boolean, restarted:boolean, reason?:string}}
   */
  reconfigure({ key, action } = {}) {
    const wasRunning = Boolean(this.child) || this.state === 'ready'
    this.stop()
    if (key !== undefined) {
      this.spec = String(key)
      this.parsed = parseHotkey(this.spec)
    }
    if (action !== undefined) this.action = String(action)
    this._fatalReason = ''
    this.restarts = 0
    if (!wasRunning) {
      this.state = 'idle'
      return { ok: this.parsed.ok, restarted: false, reason: this.parsed.ok ? undefined : this.parsed.reason }
    }
    const r = this.start()
    return { ok: r.ok !== false, restarted: true, reason: r.reason }
  }

  status() {
    return {
      hotkey: this.parsed.label || this.spec,
      action: this.action,
      mode: this.mode,
      state: this.state,
      presses: this.presses,
      error: this.lastError,
      available: this.parsed.ok,
    }
  }
}

// ---------- 配置：默认值 → 配置文件 → 工具写入的覆盖 ----------

/** 覆盖文件位置（跟其它 meta 文件放一起）。 */
export function overridesPath(dataDir) {
  return path.join(String(dataDir ?? ''), 'meta', 'hotkey.json')
}

function readOverrides(dataDir) {
  try {
    const raw = fs.readFileSync(overridesPath(dataDir), 'utf8').replace(/^\uFEFF/, '')
    const obj = JSON.parse(raw)
    return obj && typeof obj === 'object' ? obj : {}
  } catch {
    return {}
  }
}

/**
 * 合并三层配置：cordis 配置 > 覆盖文件 > 默认值。
 * 默认**关闭**：全局热键会抢系统按键，不主动开。
 */
export function resolveHotkeyConfig(config = {}, dataDir = '') {
  const stored = readOverrides(dataDir)
  const pick = (k, fallback) => (config && config[k] !== undefined ? config[k] : stored[k] !== undefined ? stored[k] : fallback)
  const action = String(pick('action', 'dictation'))
  const ALLOWED = new Set(['dictation', 'asr', 'stream', 'none'])
  return {
    enabled: Boolean(pick('enabled', false)),
    key: String(pick('key', DEFAULT_HOTKEY)),
    action: ALLOWED.has(action) ? action : 'dictation',
  }
}

/** 写入覆盖文件（工具改键时用）。只写三个已知字段，避免脏数据。 */
export function saveHotkeyConfig(dataDir, patch = {}) {
  const next = { ...readOverrides(dataDir) }
  if (patch.key !== undefined) next.key = String(patch.key)
  if (patch.action !== undefined) next.action = String(patch.action)
  if (patch.enabled !== undefined) next.enabled = Boolean(patch.enabled)
  const file = overridesPath(dataDir)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(next, null, 2), 'utf8')
  return next
}
