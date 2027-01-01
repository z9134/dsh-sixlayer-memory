/**
 * host-watch.mjs —— 监测 DeepSeek Harness 宿主本身的更新（版本 / 安装目录 / 架构变化）。
 *
 * 用法：node tools/host-watch.mjs            # 状态写到 monitor/host-state.json
 *       node tools/host-watch.mjs --reset    # 重置基线
 *
 * 设计：
 *  - 不写死安装目录：从环境变量（DSH_NODE_EXECUTABLE / DSH_INSTALL_DIR）、
 *    运行中的进程、Windows 卸载注册表、各固定盘浅层扫描里自动发现；
 *  - 读取 app.asar 的 header 拿到安装包内 `@deepseek-ai/dsh` 的版本；
 *  - 和上一次 host-state.json 对比，只报变化：宿主版本、当前安装目录、
 *    app.asar 修改时间/大小、新增/消失的安装目录、npm 上 @deepseek-ai/dsh 最新版；
 *  - 用插件 package.json 的 engines.dsh 判断当前宿主是否在兼容区间内；
 *  - 只读，不修改任何宿主文件。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIR = path.join(ROOT, 'monitor')
const STATE = path.join(DIR, 'host-state.json')
const ASAR_REL = path.join('resources', 'app.asar')
const SKIP_DIRS = new Set([
  'windows', 'program files', 'program files (x86)', 'programdata', '$recycle.bin',
  'system volume information', 'users', 'node_modules', '.git', 'recovery', 'perflogs',
])

const toArr = (v) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v])
const samePath = (a, b) => path.resolve(String(a)).toLowerCase() === path.resolve(String(b)).toLowerCase()
const norm = (p) => path.resolve(String(p)).toLowerCase()

function probeWindows() {
  if (process.platform !== 'win32') return { drives: [], processes: [], registry: [] }
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    "$d=@(Get-PSDrive -PSProvider FileSystem | ForEach-Object { $_.Root })",
    "$p=@(Get-Process | Where-Object { $_.ProcessName -match 'DeepSeek|Harness|^dsh' } | ForEach-Object { $_.Path } | Where-Object { $_ } | Sort-Object -Unique)",
    "$k=@('HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*')",
    "$r=@(Get-ItemProperty $k | Where-Object { $_.DisplayName -match 'DeepSeek|Harness' } | ForEach-Object { @{ name=$_.DisplayName; version=$_.DisplayVersion; location=$_.InstallLocation } })",
    "@{ drives=$d; processes=$p; registry=$r } | ConvertTo-Json -Depth 5 -Compress",
  ].join('; ')
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8', timeout: 25000, windowsHide: true,
    })
    const j = JSON.parse(out.trim())
    return {
      drives: toArr(j.drives).filter(Boolean),
      processes: toArr(j.processes).filter(Boolean),
      registry: toArr(j.registry).filter((x) => x && x.location),
    }
  } catch (error) {
    return { drives: [], processes: [], registry: [], error: error.message }
  }
}

/** 从 DSH_INSTALL_DIR（.../resources/app.asar/dsh/node_modules/@deepseek-ai/dsh）反推安装根目录 */
function rootFromInstallDir(installDir) {
  const raw = String(installDir ?? '')
  if (!raw) return null
  const idx = raw.toLowerCase().indexOf('resources')
  if (idx <= 0) return null
  return path.resolve(raw.slice(0, idx).replace(/[\\/]+$/, ''))
}

function scanDrives(drives) {
  const found = []
  const check = (dir) => {
    try {
      if (fs.existsSync(path.join(dir, ASAR_REL))) {
        const abs = path.resolve(dir)
        if (!found.some((x) => samePath(x, abs))) found.push(abs)
        return true
      }
    } catch { /* 无权限/不存在 */ }
    return false
  }
  for (const root of drives) {
    let top = []
    try {
      top = fs.readdirSync(root, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith('_') && !e.name.startsWith('.') && !SKIP_DIRS.has(e.name.toLowerCase()))
        .map((e) => path.join(root, e.name))
    } catch { continue }
    for (const d of top) {
      if (check(d)) continue
      let subs = []
      try {
        subs = fs.readdirSync(d, { withFileTypes: true })
          .filter((e) => e.isDirectory() && !e.name.startsWith('_') && !e.name.startsWith('.') && !SKIP_DIRS.has(e.name.toLowerCase()))
          .map((e) => path.join(d, e.name))
      } catch { continue }
      for (const s of subs) check(s)
    }
  }
  return found
}

/** 读取 app.asar 内 `@deepseek-ai/dsh` 的版本 / Node 版本；不依赖任何第三方库 */
function inspectAsar(asar) {
  const fd = fs.openSync(asar, 'r')
  try {
    const head = Buffer.alloc(16)
    fs.readSync(fd, head, 0, 16, 0)
    const headerPickleSize = head.readUInt32LE(4)
    const headerStringSize = head.readUInt32LE(12)
    if (headerStringSize < 2 || headerStringSize > 256 * 1024 * 1024 || headerPickleSize < headerStringSize) return null
    const headerBuf = Buffer.alloc(headerStringSize)
    fs.readSync(fd, headerBuf, 0, headerStringSize, 16)
    const json = JSON.parse(headerBuf.toString('utf8'))
    const base = 8 + headerPickleSize
    const entryOf = (rel) => {
      let e = json
      for (const part of rel.split('/')) {
        e = e?.files?.[part]
        if (!e) return null
      }
      return e.size === undefined ? null : e
    }
    const readEntry = (rel) => {
      const e = entryOf(rel)
      if (!e) return null
      const len = Math.min(Number(e.size), 512 * 1024)
      const buf = Buffer.alloc(len)
      fs.readSync(fd, buf, 0, len, base + Number(e.offset))
      return buf.toString('utf8')
    }
    let version = ''
    let nodeVersion = ''
    let runtimeVersion = ''
    try {
      const pkg = JSON.parse(readEntry('dsh/node_modules/@deepseek-ai/dsh/package.json') ?? 'null')
      if (pkg?.version) version = String(pkg.version)
    } catch { /* 结构可能变，稍后回退 */ }
    try {
      const headText = readEntry('dsh/desktop-runtime.json') ?? ''
      const rev = /["']release["']\s*:\s*\{[\s\S]*?["']version["']\s*:\s*["']([^"']+)["']/.exec(headText)
      if (rev) runtimeVersion = rev[1]
      const nv = /["']nodeVersion["']\s*:\s*["']([^"']+)["']/.exec(headText)
      if (nv) nodeVersion = nv[1]
    } catch { /* 忽略 */ }
    return { version: version || runtimeVersion, runtimeVersion, nodeVersion }
  } catch {
    return null
  } finally {
    try { fs.closeSync(fd) } catch { /* ignore */ }
  }
}

// ---------- 语义化版本比较（含 prerelease；与宿主对预发布版的兼容性判定一致） ----------
function parseVer(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(v ?? '').trim())
  if (!m) return null
  return { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] ? m[4].split('.') : [] }
}
function cmpPre(a, b) {
  if (!a.length && !b.length) return 0
  if (!a.length) return 1
  if (!b.length) return -1
  const n = Math.max(a.length, b.length)
  for (let i = 0; i < n; i++) {
    if (a[i] === undefined) return -1
    if (b[i] === undefined) return 1
    const na = /^\d+$/.test(a[i])
    const nb = /^\d+$/.test(b[i])
    if (na && nb) {
      const d = Number(a[i]) - Number(b[i])
      if (d) return d < 0 ? -1 : 1
    } else if (na !== nb) {
      return na ? -1 : 1
    } else if (a[i] !== b[i]) {
      return a[i] < b[i] ? -1 : 1
    }
  }
  return 0
}
function cmpVer(a, b) {
  for (const k of ['major', 'minor', 'patch']) {
    if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1
  }
  return cmpPre(a.pre, b.pre)
}
function satisfies(version, range) {
  const v = parseVer(version)
  if (!v) return false
  const text = String(range ?? '').trim()
  if (!text) return false
  return text.split('||').some((part) => {
    const tokens = part.trim().split(/\s+/).filter(Boolean)
    if (!tokens.length) return true
    return tokens.every((tok) => {
      if (tok === '*' || tok === 'x' || tok === 'latest') return true
      const m = /^(>=|<=|>|<|=|\^|~)?(.+)$/.exec(tok)
      if (!m) return false
      const op = m[1] ?? '='
      const base = parseVer(m[2])
      if (!base) return false
      if (op === '=') return cmpVer(v, base) === 0
      if (op === '>=') return cmpVer(v, base) >= 0
      if (op === '<=') return cmpVer(v, base) <= 0
      if (op === '>') return cmpVer(v, base) > 0
      if (op === '<') return cmpVer(v, base) < 0
      if (op === '^') {
        const upper = base.major > 0
          ? { major: base.major + 1, minor: 0, patch: 0, pre: [] }
          : base.minor > 0
            ? { major: 0, minor: base.minor + 1, patch: 0, pre: [] }
            : { major: 0, minor: 0, patch: base.patch + 1, pre: [] }
        return cmpVer(v, base) >= 0 && cmpVer(v, upper) < 0
      }
      if (op === '~') {
        const upper = { major: base.major, minor: base.minor + 1, patch: 0, pre: [] }
        return cmpVer(v, base) >= 0 && cmpVer(v, upper) < 0
      }
      return false
    })
  })
}

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE, 'utf8'))
  } catch {
    return null
  }
}

async function fetchNpm(timeoutMs = 15000) {
  const c = new AbortController()
  const t = setTimeout(() => c.abort(), timeoutMs)
  try {
    const r = await fetch('https://registry.npmjs.org/@deepseek-ai/dsh', {
      signal: c.signal,
      headers: { 'user-agent': 'dsh-sixlayer-host-watch' },
    })
    if (!r.ok) throw new Error('HTTP ' + r.status)
    const j = await r.json()
    const latest = j['dist-tags']?.latest ?? ''
    const at = latest ? j.time?.[latest] ?? '' : ''
    return { latest, publishedAt: at }
  } finally {
    clearTimeout(t)
  }
}

async function snapshot() {
  const env = process.env
  const probe = probeWindows()
  const envRoot = env.DSH_NODE_EXECUTABLE && fs.existsSync(env.DSH_NODE_EXECUTABLE)
    ? path.dirname(env.DSH_NODE_EXECUTABLE)
    : null
  const envInstallRoot = rootFromInstallDir(env.DSH_INSTALL_DIR)

  const runningDirs = []
  for (const exe of probe.processes) {
    const dir = path.dirname(exe)
    try {
      if (fs.existsSync(path.join(dir, ASAR_REL))) runningDirs.push(dir)
    } catch { /* ignore */ }
  }

  const prev = loadState()
  const candidates = []
  const trusted = []
  const add = (dir, isTrusted = false) => {
    if (!dir) return
    const abs = path.resolve(dir)
    if (isTrusted) trusted.push(abs)
    if (!candidates.some((x) => samePath(x, abs))) candidates.push(abs)
  }
  add(envRoot, true)
  add(envInstallRoot, true)
  for (const d of runningDirs) add(d, true)
  for (const r of probe.registry) add(r.location, true)
  for (const i of prev?.installs ?? []) add(i.dir)
  const scanned = scanDrives(probe.drives)
  for (const d of scanned) add(d)

  const installs = []
  for (const dir of candidates) {
    const asar = path.join(dir, ASAR_REL)
    let st = null
    try { st = fs.statSync(asar) } catch { continue }
    const info = inspectAsar(asar)
    // 磁盘扫描会碰到其它 Electron 应用（AnythingLLM 等）；只有可信来源（环境变量/进程/注册表）
    // 或确认包内有 @deepseek-ai/dsh 的才算 DSH 安装
    const isTrusted = trusted.some((d) => samePath(d, dir))
    if (!info?.version && !isTrusted) continue
    const reg = probe.registry.find((r) => r.location && samePath(r.location, dir))
    installs.push({
      dir,
      version: info?.version ?? '',
      runtimeVersion: info?.runtimeVersion ?? '',
      nodeVersion: info?.nodeVersion ?? '',
      asarSize: st.size,
      asarMtime: Math.round(st.mtimeMs),
      registryVersion: reg?.version ?? '',
    })
  }

  // 当前宿主：环境变量里的 exe 目录优先，其次运行中进程所在目录
  let active = null
  if (envRoot) active = installs.find((i) => samePath(i.dir, envRoot)) ?? null
  if (!active && runningDirs.length) active = installs.find((i) => runningDirs.some((d) => samePath(d, i.dir))) ?? null
  if (!active && envInstallRoot) active = installs.find((i) => samePath(i.dir, envInstallRoot)) ?? null
  if (!active && installs.length) active = installs[0]
  if (active) active.active = true

  const pluginPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  const enginesDsh = pluginPkg.engines?.dsh ?? ''
  let npm = null
  try { npm = await fetchNpm() } catch (error) { npm = { error: error.message } }

  return {
    ts: new Date().toISOString(),
    env: {
      executable: env.DSH_NODE_EXECUTABLE ?? '',
      installDir: env.DSH_INSTALL_DIR ?? '',
      profileDir: env.DSH_PROFILE_DIR ?? '',
    },
    probe: { error: probe.error ?? '', registry: probe.registry, runningDirs },
    active: active
      ? {
          dir: active.dir,
          version: active.version,
          nodeVersion: active.nodeVersion,
          asarSize: active.asarSize,
          asarMtime: active.asarMtime,
        }
      : null,
    installs,
    npm: npm ?? null,
    plugin: {
      version: pluginPkg.version,
      enginesDsh,
      compatible: active && active.version ? satisfies(active.version, enginesDsh) : false,
    },
  }
}

function render(prev, cur) {
  const out = []
  const head = `🧭 DSH 宿主监测 ${new Date(cur.ts).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}`
  out.push(head)
  const triggers = []

  if (cur.active && cur.active.version) {
    const a = cur.active
    const compat = cur.plugin.compatible
    out.push(`本机宿主 ${a.version} · 安装目录 ${a.dir}${a.nodeVersion ? `（Node ${a.nodeVersion}）` : ''}`)
    out.push(`插件 ${cur.plugin.version} · engines.dsh ${cur.plugin.enginesDsh || '(未声明)'} → ${compat ? '兼容 ✓' : '不兼容 ✗'}`)
    if (!compat) triggers.push(`插件 engines.dsh 不兼容当前宿主 ${a.version}`)
  } else {
    out.push('⚠️ 没找到可读取版本的 DSH 安装（环境变量/进程/注册表/磁盘扫描都没命中）')
    triggers.push('未定位到 DSH 宿主')
  }

  if (cur.npm && !cur.npm.error) {
    const latest = cur.npm.latest
    const installed = cur.active?.version ?? ''
    let tag = ''
    if (latest && installed) {
      const a = parseVer(latest)
      const b = parseVer(installed)
      if (a && b && cmpVer(a, b) > 0) tag = '（比本机新）'
      else if (a && b && cmpVer(a, b) === 0) tag = '（与本机一致）'
    }
    out.push(`npm @deepseek-ai/dsh latest ${latest || '?'}${cur.npm.publishedAt ? `（${cur.npm.publishedAt.slice(0, 10)} 发布）` : ''}${tag}`)
  } else {
    out.push(`npm @deepseek-ai/dsh 读取失败：${cur.npm?.error ?? '未知'}`)
  }

  const others = cur.installs.filter((i) => !cur.active || !samePath(i.dir, cur.active.dir))
  if (others.length) {
    out.push(`其他安装：${others.map((i) => `${i.dir}（${i.version || '版本未知'}）`).join(' · ')}`)
  }

  if (!prev) {
    out.push('首次运行，已建立基线')
  } else {
    const changes = []
    const p = prev.active
    const c = cur.active
    if (p && c && !samePath(p.dir, c.dir)) {
      changes.push(`当前宿主安装目录变化：${p.dir} → ${c.dir}`)
    }
    if (p && c && p.version !== c.version) {
      changes.push(`宿主版本变化：${p.version || '?'} → ${c.version || '?'}`)
    }
    if (c) {
      const old = (prev.installs ?? []).find((i) => samePath(i.dir, c.dir))
      if (old && (old.asarSize !== c.asarSize || old.asarMtime !== c.asarMtime)) {
        changes.push('宿主安装文件有变动（app.asar 大小/修改时间变了' + (p && c && p.version === c.version ? '，版本号未变' : '') + '）')
      }
    }
    const oldDirs = (prev.installs ?? []).map((i) => i.dir)
    const newDirs = cur.installs.map((i) => i.dir)
    const added = newDirs.filter((d) => !oldDirs.some((o) => samePath(o, d)))
    const removed = oldDirs.filter((d) => !newDirs.some((n) => samePath(n, d)))
    if (added.length) changes.push(`新增安装目录：${added.join('、')}`)
    if (removed.length) changes.push(`安装目录消失：${removed.join('、')}`)
    if (prev.plugin?.enginesDsh !== cur.plugin.enginesDsh) {
      changes.push(`插件 engines.dsh 变化：${prev.plugin?.enginesDsh} → ${cur.plugin.enginesDsh}`)
    }
    if (prev.npm?.latest && cur.npm?.latest && prev.npm.latest !== cur.npm.latest) {
      changes.push(`npm 上 @deepseek-ai/dsh latest 变化：${prev.npm.latest} → ${cur.npm.latest}`)
    }
    if (cur.npm?.latest && cur.active?.version) {
      const a = parseVer(cur.npm.latest)
      const b = parseVer(cur.active.version)
      if (a && b && cmpVer(a, b) > 0) changes.push(`npm 上 @deepseek-ai/dsh 已有比本机新的版本 ${cur.npm.latest}（本机 ${cur.active.version}）`)
    }
    if (changes.length) {
      out.push('变化：')
      for (const ch of changes) out.push('  ⚠️ ' + ch)
      // 只有宿主本身变化/不兼容算需要适配；单纯 npm 发新版先提示
      if (changes.some((ch) => /宿主版本变化|安装目录|app\.asar|engines\.dsh|比本机新/.test(ch))) triggers.push('宿主有更新')
    } else {
      out.push('变化：无')
    }
  }

  if (triggers.length) {
    out.push(`👉 ${[...new Set(triggers)].join('；')} → 按定时任务里的宿主更新流程（dsh-upgrade-plugin）检查并更新插件`)
  } else {
    out.push('无需动作')
  }
  return out.join('\n')
}

const args = process.argv.slice(2)
if (args.includes('--reset')) {
  fs.rmSync(STATE, { force: true })
  console.log('宿主监测基线已重置')
}

const prev = loadState()
const cur = await snapshot()
fs.mkdirSync(DIR, { recursive: true })
fs.writeFileSync(STATE, JSON.stringify(cur, null, 2), 'utf8')
console.log(render(prev, cur))
