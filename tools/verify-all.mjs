#!/usr/bin/env node
/**
 * verify-all.mjs — 一键跑完全部回归（preflight 之后使用）。
 * 用法：node tools/verify-all.mjs
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const toolsDir = path.resolve('tools')
const suites = fs
  .readdirSync(toolsDir)
  .filter((f) => /^(p\d+|write-chain|smoke|phase2|validate-tools)\.mjs$/.test(f))
  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))

let failed = 0
// 这几个套件依赖真实网络/大模型加载，偶发超时；失败后重跑一次再定性，
// 避免把"网络抖了一下"当成回归失败（重跑仍失败才算真失败）。
const FLAKY = new Set(['p32.mjs', 'p37.mjs', 'p35.mjs'])

function runSuite(file) {
  const out = execFileSync(process.execPath, [path.join(toolsDir, file)], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return out.trim().split('\n').filter(Boolean).pop() ?? ''
}

for (const file of suites) {
  try {
    const lastLine = runSuite(file)
    console.log(`OK   ${file.padEnd(18)} ${lastLine.replace(/^[A-Z0-9-]+\s*OK\s*/, '')}`)
  } catch (error) {
    let recovered = false
    if (FLAKY.has(file)) {
      try {
        const lastLine = runSuite(file)
        console.log(`OK   ${file.padEnd(18)} ${lastLine.replace(/^[A-Z0-9-]+\s*OK\s*/, '')}  (重跑通过)`)
        recovered = true
      } catch {
        /* 重跑也失败，走下面的报错 */
      }
    }
    if (recovered) continue
    failed += 1
    console.log(`FAIL ${file}`)
    const tail = String(error.stdout ?? '').trim().split('\n').slice(-4).join('\n')
    if (tail) console.log(tail)
  }
}

console.log('')
if (failed === 0) {
  console.log(`VERIFY OK — ${suites.length} 个套件全过。`)
  process.exit(0)
}
console.log(`VERIFY FAILED — ${failed} 个套件失败。`)
process.exit(1)
