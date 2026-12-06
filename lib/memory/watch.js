/**
 * watch.js —— "一直看着屏幕"：低频率截帧，滚动保留最近一小段。
 *
 * 为什么不做真正的实时（比如 30fps 喂给模型）：一帧图就是几百到上千 token，
 * 每秒一帧一天能烧掉一座矿。所以这里取一个折中：
 *   - 每 2 秒截一张，只落盘、不调模型，代价接近 0（ffmpeg 一帧约 100ms）
 *   - 只留最近 15 张（约 30 秒）
 *   - 提问时挑 2–3 张（现在 + 4 秒前）一起发出去 —— 模型能看出"动"和"上下文"
 *
 * 这样它回答时看到的是"刚才这段画面"，而不是你按快门那一刻的一张照片。
 *
 * @module memory/watch
 */
import fs from 'node:fs'
import path from 'node:path'
import { captureScreen } from './screen.js'

export class ScreenWatcher {
  constructor({ ffmpegPath = 'ffmpeg.exe', dir = '', intervalMs = 2000, keep = 15, width = 1280, logger = () => {} } = {}) {
    this.ffmpegPath = ffmpegPath
    this.dir = dir
    this.intervalMs = Math.max(500, Number(intervalMs) || 2000)
    this.keep = Math.max(2, Math.min(Number(keep) || 15, 60))
    this.width = width
    this.log = logger
    this.timer = null
    this.frames = [] // {file, at}
    this.busy = false
    this.stats = { shots: 0, dropped: 0, skipped: 0 }
  }

  get active() {
    return Boolean(this.timer)
  }

  start() {
    if (this.timer) return { ok: true, already: true }
    try {
      fs.mkdirSync(this.dir, { recursive: true })
      // 清掉上一轮的残留
      for (const f of fs.readdirSync(this.dir)) {
        if (/^watch-\d+\.jpg$/.test(f)) {
          try {
            fs.unlinkSync(path.join(this.dir, f))
          } catch {
            /* 忽略 */
          }
        }
      }
    } catch (error) {
      return { ok: false, reason: error.message }
    }
    this.frames = []
    this.timer = setInterval(() => void this._tick(), this.intervalMs)
    this.timer.unref?.()
    void this._tick()
    this.log(`watch: 开始，每 ${this.intervalMs}ms 一帧，保留 ${this.keep} 张`)
    return { ok: true }
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    try {
      for (const f of fs.readdirSync(this.dir)) {
        if (/^watch-\d+\.jpg$/.test(f)) fs.unlinkSync(path.join(this.dir, f))
      }
    } catch {
      /* 忽略 */
    }
    this.frames = []
    this.log('watch: 停止')
  }

  async _tick() {
    if (this.busy) {
      this.stats.skipped += 1
      return
    }
    this.busy = true
    try {
      const out = path.join(this.dir, `watch-${Date.now()}.jpg`)
      const r = await captureScreen({ ffmpegPath: this.ffmpegPath, outDir: this.dir, width: this.width, timeoutMs: 4000 })
      if (r.ok) {
        // captureScreen 自己起名字，这里改成 watch- 前缀便于清理
        const target = out.replace(/watch-/, 'watch-')
        try {
          if (r.file !== target) fs.renameSync(r.file, target)
        } catch {
          /* 重命名失败就沿用原文件 */
        }
        this.frames.push({ file: fs.existsSync(target) ? target : r.file, at: Date.now() })
        this.stats.shots += 1
        while (this.frames.length > this.keep) {
          const old = this.frames.shift()
          try {
            fs.unlinkSync(old.file)
            this.stats.dropped += 1
          } catch {
            /* 忽略 */
          }
        }
      }
    } catch (error) {
      this.log('watch: 截帧失败 ' + (error?.message ?? error))
    } finally {
      this.busy = false
    }
  }

  /**
   * 取最近 n 张，按时间正序。会返回 `间隔是否足够` 的信息给调用方决定用几张。
   * @returns {Array<{file:string, at:number}>}
   */
  recent(n = 2) {
    const want = Math.max(1, Math.min(Number(n) || 2, this.keep))
    return this.frames.slice(-want)
  }

  status() {
    return {
      active: this.active,
      intervalMs: this.intervalMs,
      keep: this.keep,
      frames: this.frames.length,
      spanMs: this.frames.length ? this.frames[this.frames.length - 1].at - this.frames[0].at : 0,
      ...this.stats,
    }
  }
}
