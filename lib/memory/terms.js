/**
 * terms.js —— 语音识别的"热词纠错"层。
 *
 * 为什么需要：ASR 模型再大也只是"听过什么"，没见过你的专有名词。
 * 实测本地模型和 DeepSeek 云端都把「后室」听成「后世」——不是模型小，是没这个词。
 *
 * 做法：维护一份个人词典（游戏名、角色、地名、项目名），识别出字后按"等长窗口 + 汉明距离"替换：
 *   后世第三关  →  后室第三关      （术语 后室第三关，差 1 个字）
 * 只在"差得很近"时替换，宁可漏改，不可乱改——把正确的字改坏比不改更糟。
 *
 * @module memory/terms
 */
import fs from 'node:fs'
import path from 'node:path'

/** 内置种子词（这几句是你实际说错过/说过的）。 */
export const DEFAULT_TERMS = [
  '逃离后室',
  '后室第三关',
  '后室',
  '大肥鱼',
  '鲸鱼娘',
  '三角洲',
  'DeepSeek',
  'DeepSeek Harness',
  'DSH',
  '微信输入法',
]

export function termsPath(dataDir) {
  return path.join(String(dataDir ?? ''), 'meta', 'terms.json')
}

export function loadTerms(dataDir) {
  const file = termsPath(dataDir)
  let custom = []
  try {
    const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
    const obj = JSON.parse(raw)
    if (Array.isArray(obj)) custom = obj
    else if (Array.isArray(obj?.terms)) custom = obj.terms
  } catch {
    /* 没有就用默认 */
  }
  const merged = [...new Set([...custom.map(String), ...DEFAULT_TERMS])].filter((t) => t && t.length >= 2)
  return merged
}

export function saveTerms(dataDir, terms) {
  const clean = [...new Set((terms ?? []).map(String).filter((t) => t.length >= 2))]
  const file = termsPath(dataDir)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify({ terms: clean }, null, 2), 'utf8')
  return clean
}

/** 等长子串的汉明距离（不同字符数）。 */
function hamming(a, b) {
  if (a.length !== b.length) return Number.POSITIVE_INFINITY
  let d = 0
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) d += 1
  return d
}

/**
 * 同音字组（只收这个项目里真会混的）。
 * 两个字长度的术语太短，只有"同音替换"才敢改——「后面」和「后室」不是同音，不能动。
 */
export const HOMOPHONES = [
  ['室', '世', '市', '式', '是', '试', '事', '势'],
  ['后', '候', '厚'],
  ['关', '观', '官', '冠'],
  ['鱼', '渔', '余'],
  ['鲸', '京', '惊'],
  ['角', '脚', '饺'],
  ['洲', '州', '舟', '周'],
  ['第', '弟', '递'],
  ['鲨', '沙', '纱'],
]

const SOUND_GROUP = new Map()
for (const group of HOMOPHONES) {
  for (const ch of group) SOUND_GROUP.set(ch, new Set(group))
}

/** 两个字是否同音（在同一组里）。未知字符一律视为不同音。 */
export function sameSound(a, b) {
  if (a === b) return true
  const g = SOUND_GROUP.get(a)
  return Boolean(g && g.has(b))
}

/** 窗口里与术语不同的那些字，是否都是"同音替换"。 */
function allHomophones(win, term) {
  for (let i = 0; i < win.length; i += 1) {
    if (win[i] !== term[i] && !sameSound(win[i], term[i])) return false
  }
  return true
}

/** 允许多少差异：两个字只认同音替换；三到五个字容 1 个；更长的容 2 个。 */
function allowedDiff(len) {
  if (len <= 2) return 1 // 但必须过 allHomophones
  if (len <= 5) return 1
  return 2
}

/**
 * 热词纠错。保守策略：只在窗口与术语"几乎一样、只差一两个字"时替换。
 * @param {string} text
 * @param {string[]} terms
 * @returns {{text:string, fixes:Array<{from:string,to:string,at:number}>}}
 */
export function correctText(text, terms = DEFAULT_TERMS) {
  let out = String(text ?? '')
  const fixes = []
  if (!out) return { text: out, fixes }
  // 长词优先，避免「后室」先替换掉「后室第三关」里的字
  const sorted = [...new Set(terms.filter(Boolean))].sort((a, b) => b.length - a.length)
  for (const term of sorted) {
    const len = term.length
    if (len < 2 || out.includes(term)) continue
    const limit = allowedDiff(len)
    let i = 0
    while (i + len <= out.length) {
      const win = out.slice(i, i + len)
      if (win === term) {
        i += len
        continue
      }
      const d = hamming(win, term)
      if (d > 0 && d <= limit && win[0] === term[0] && (len > 2 || allHomophones(win, term))) {
        out = out.slice(0, i) + term + out.slice(i + len)
        fixes.push({ from: win, to: term, at: i })
        i += len
        continue
      }
      i += 1
    }
  }
  return { text: out, fixes }
}
