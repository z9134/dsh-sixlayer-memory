/**
 * screen.js —— 截一张当前屏幕，给"语音提问"配上画面。
 *
 * 为什么用 ffmpeg 而不是截图库：DSH 桌面版本来就带了一份 ffmpeg（see-now / 语音都靠它），
 * 零新依赖，而且 gdigrab 抓的是真实桌面（游戏窗口化时能抓到画面）。
 *
 * 输出统一缩到 1280 宽的 JPEG：PNG 截图动辄 1MB，base64 之后模型侧容易超限；
 * JPEG q4 大约 150KB，看得清 UI，也不至于把请求撑爆。
 *
 * @module memory/screen
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const DEFAULT_WIDTH = 1280

/**
 * 截屏一张。
 * @returns {Promise<{ok:boolean, file?:string, bytes?:number, mediaType?:string, reason?:string}>}
 */
export function captureScreen({ ffmpegPath = 'ffmpeg.exe', outDir = '', width = DEFAULT_WIDTH, timeoutMs = 8000 } = {}) {
  return new Promise((resolve) => {
    const dir = outDir || path.join(os.tmpdir(), 'dsh-memory-shot')
    let file
    try {
      fs.mkdirSync(dir, { recursive: true })
      file = path.join(dir, `shot-${Date.now()}.jpg`)
    } catch (error) {
      resolve({ ok: false, reason: `建目录失败：${error.message}` })
      return
    }
    const w = Math.max(320, Math.min(Number(width) || DEFAULT_WIDTH, 2560))
    let child
    try {
      child = spawn(
        ffmpegPath,
        ['-hide_banner', '-loglevel', 'error', '-f', 'gdigrab', '-i', 'desktop', '-frames:v', '1', '-vf', `scale=${w}:-1`, '-q:v', '4', '-y', file],
        { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] },
      )
    } catch (error) {
      resolve({ ok: false, reason: error.message })
      return
    }
    let err = ''
    let settled = false
    const done = (r) => {
      if (settled) return
      settled = true
      resolve(r)
    }
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* 忽略 */
      }
      done({ ok: false, reason: '截屏超时' })
    }, timeoutMs)
    child.stderr.on('data', (c) => {
      err += c.toString('utf8')
    })
    child.on('error', (e) => {
      clearTimeout(timer)
      done({ ok: false, reason: e.message })
    })
    child.on('exit', (code) => {
      clearTimeout(timer)
      if (code !== 0) {
        done({ ok: false, reason: `ffmpeg 退出 ${code}${err ? '：' + err.trim().slice(0, 120) : ''}` })
        return
      }
      try {
        const bytes = fs.statSync(file).size
        if (bytes < 1024) {
          done({ ok: false, reason: '截图是空的' })
          return
        }
        done({ ok: true, file, bytes, mediaType: 'image/jpeg' })
      } catch (error) {
        done({ ok: false, reason: error.message })
      }
    })
  })
}

/** 读成 base64，给消息内容里的 image part 用。 */
export function toImagePart(file, mediaType = 'image/jpeg') {
  const data = fs.readFileSync(file).toString('base64')
  return { type: 'image', source: { type: 'base64', data, media_type: mediaType } }
}

/** dsh-pet 的 chat 接口要的是 `{ mediaType, data }` 形状的附件。 */
export function toAttachment(file, mediaType = 'image/jpeg') {
  return { mediaType, data: fs.readFileSync(file).toString('base64') }
}
