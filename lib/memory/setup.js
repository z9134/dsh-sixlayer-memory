/**
 * setup.js —— 语音链路的体检与"一键补装"。
 *
 * 插件本体不含模型（体积原因），所以新机器上装完插件语音是用不了的。
 * 这个模块负责：检查缺什么 → 告诉用户怎么补 → 能补的直接补（断点续传 + 大小校验）。
 *
 * @module memory/setup
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { resolveFfmpeg } from './asr.js'
import { MODEL_MIN_BYTES, MODEL_DIR_NAME as FINAL_DIR, MODEL_FILE as FINAL_FILE, TOKENS_FILE, resolveFinalModel } from './final-asr.js'
import { loadSherpaDetailed, resolveModelDirDetailed } from './stream-asr.js'

const MIRROR = 'https://hf-mirror.com/csukuangfj'

/**
 * 模型文件清单：[文件名, 字节数, sha256]。
 * 下载后必须同时对上大小与 sha256 —— 只校验字节数挡不住镜像被投毒／半截文件换个长度。
 */
export const STREAM_MODEL = {
  name: 'streaming-zh-14M',
  repo: `${MIRROR}/sherpa-onnx-streaming-zipformer-zh-14M-2023-02-23/resolve/main`,
  files: [
    ['encoder-epoch-99-avg-1.onnx', 40948171, '84c6a8f372686faa5b8f45f2d79f0816f76dcd9f547acb9a90eba2772d7eda8b'],
    ['decoder-epoch-99-avg-1.onnx', 7509745, '5ee0f03a2768ff1d5c83ef3a493243c7935d316cd41280037b14783a3467cc78'],
    ['joiner-epoch-99-avg-1.onnx', 7109975, '030212efaea9a8b6a4fa98faf6ac6055529c4408cf4865e898220ddd02780f34'],
    ['tokens.txt', 48697, '8b294db9045d6e5f94647f4c1eec1af4da143a75053c399611444b378ff966ac'],
  ],
}

/** 终稿模型：SenseVoice（含粤语）。 */
export const FINAL_MODEL = {
  name: FINAL_DIR,
  repo: `${MIRROR}/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main`,
  files: [
    [FINAL_FILE, 239233841, 'c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51'],
    [TOKENS_FILE, 315894, 'f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc'],
  ],
}

function stat(p) {
  try {
    return fs.statSync(p).size
  } catch {
    return -1
  }
}

/**
 * 体检：返回逐项结果。
 * @returns {{items:Array<{id:string,label:string,ok:boolean,detail:string,fix?:string}>, ok:boolean}}
 */
export function checkEnvironment({ dataDir = '', ffmpegPath = '' } = {}) {
  const items = []
  const ffmpeg = ffmpegPath || resolveFfmpeg()
  items.push({
    id: 'ffmpeg',
    label: 'ffmpeg（录音与截图）',
    ok: Boolean(ffmpeg) && fs.existsSync(ffmpeg),
    detail: ffmpeg ? String(ffmpeg) : '没找到',
    fix: 'ffmpeg 一般在 ~/.dsh/tools/ffmpeg/bin/ 下；DSH 桌面版自带',
  })

  const sherpa = loadSherpaDetailed({ dataDir })
  items.push({
    id: 'sherpa',
    label: 'sherpa-onnx 运行时',
    ok: Boolean(sherpa.sherpa),
    detail: sherpa.sherpa ? `已加载（候选 ${(sherpa.tried ?? []).length} 个）` : `候选都没有：${(sherpa.tried ?? []).join(' | ') || '(无)'}`,
    fix: 'npm i sherpa-onnx-node 到 ~/.dsh/memory-core/runtime/',
  })

  const stream = resolveModelDirDetailed()
  const streamOk = Boolean(stream.dir)
  items.push({
    id: 'stream-model',
    label: '流式识别模型（边说边出字）',
    ok: streamOk,
    detail: streamOk ? String(stream.dir) : `候选：${(stream.tried ?? []).join(' | ') || '(无)'}`,
    fix: 'mem_setup({ action: "install", what: "stream" })',
  })

  const finalDir = resolveFinalModel({ dataDir })
  items.push({
    id: 'final-model',
    label: '终稿模型 SenseVoice（更准 + 粤语）',
    ok: Boolean(finalDir),
    detail: finalDir ? finalDir : '没装（不影响用，只是没有终稿重解）',
    fix: 'mem_setup({ action: "install", what: "final" })',
  })

  return { items, ok: items.every((i) => i.ok) }
}

/** 把宿主能力自检也并进体检结果（面板与 mem_setup 共用）。 */
export function checkWithHost({ dataDir = '', ffmpegPath = '' } = {}, hostCompat = null) {
  const base = checkEnvironment({ dataDir, ffmpegPath })
  if (!hostCompat) return base
  const items = [...base.items, ...hostCompat.items.map((i) => ({ ...i, label: '宿主 · ' + i.label, fix: i.fix ?? '升级 DSH 或反馈这个服务的改名' }))]
  return { items, ok: base.ok && hostCompat.ok }
}

/** 流式算 SHA-256：模型有 200MB+，一次 readFileSync 会把整个文件读进内存。 */
function sha256Of(p) {
  let fd = -1
  try {
    fd = fs.openSync(p, 'r')
    const hash = createHash('sha256')
    const buf = Buffer.alloc(1024 * 1024)
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null)
      if (n <= 0) break
      hash.update(buf.subarray(0, n))
    }
    return hash.digest('hex')
  } catch {
    return ''
  } finally {
    if (fd >= 0) {
      try {
        fs.closeSync(fd)
      } catch {
        /* 忽略 */
      }
    }
  }
}

/** 把模型文件逐个下到 dir：断点续传 + 大小与 SHA-256 双校验。 */
export async function downloadModel(spec, dir, { logger = () => {}, timeoutMs = 30 * 60 * 1000 } = {}) {
  fs.mkdirSync(dir, { recursive: true })
  const results = []
  const curl = process.platform === 'win32' ? 'curl.exe' : 'curl'
  for (const [file, expected, expectedSha] of spec.files) {
    const dest = path.join(dir, file)
    if (stat(dest) === expected && (!expectedSha || sha256Of(dest) === expectedSha)) {
      results.push({ file, ok: true, skipped: true, sha256: expectedSha || '' })
      continue
    }
    const url = `${spec.repo}/${file}`
    const started = Date.now()
    // curl 在 Windows 10+ 自带；-C - 断点续传，--max-time 兜底
    const code = await new Promise((resolve) => {
      const child = spawn(curl, ['-sS', '-L', '-C', '-', '--max-time', String(Math.round(timeoutMs / 1000)), '-o', dest, url], {
        windowsHide: true,
        stdio: 'ignore',
      })
      child.on('error', () => resolve(-1))
      child.on('exit', (c) => resolve(c ?? -1))
    })
    const size = stat(dest)
    const sha = sha256Of(dest)
    const sizeOk = size === expected
    const shaOk = !expectedSha || sha === expectedSha
    const ok = sizeOk && shaOk
    if (!ok) {
      // 大小或哈希对不上：删掉，免得下次误当成"已下载"拿去加载
      try {
        fs.unlinkSync(dest)
      } catch {
        /* 忽略 */
      }
    }
    logger(
      `setup: ${file} ${ok ? '完成' : '校验失败'} ${Math.round(size / 1048576)}/${Math.round(expected / 1048576)}MB ` +
        `sha256=${ok ? 'ok' : sha ? 'mismatch' : '缺失'} ${Math.round((Date.now() - started) / 1000)}s curl=${code}`,
    )
    results.push({ file, ok, size, expected, sha256: sha, shaOk })
  }
  return { ok: results.every((r) => r.ok), results }
}

/** 流式模型目标目录（沿用现有 home 解析）。 */
export function streamModelTargetDir({ dataDir = '', env = process.env } = {}) {
  const homes = []
  if (env.DSH_HOME) homes.push(env.DSH_HOME)
  if (env.USERPROFILE) homes.push(path.join(env.USERPROFILE, '.dsh'))
  if (dataDir) return path.join(dataDir, 'models', STREAM_MODEL.name)
  return path.join(homes[0] ?? process.cwd(), 'memory-core', 'models', STREAM_MODEL.name)
}

export function finalModelTargetDir({ dataDir = '', env = process.env } = {}) {
  const homes = []
  if (env.DSH_HOME) homes.push(env.DSH_HOME)
  if (env.USERPROFILE) homes.push(path.join(env.USERPROFILE, '.dsh'))
  if (dataDir) return path.join(dataDir, 'models', FINAL_MODEL.name)
  return path.join(homes[0] ?? process.cwd(), 'memory-core', 'models', FINAL_MODEL.name)
}

export { MODEL_MIN_BYTES }
