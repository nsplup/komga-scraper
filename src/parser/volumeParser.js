import { tokenize, scanInput, NUMERIC_TOKENS } from './tokens.js'
import { convertFullToHalf } from '../utils/normalizeStr.js'

/**
 * 卷号解析器
 *
 * 1. 优先按用户在 config 中声明的模板（bookNameTemplates）扫描，如 "Vol.%{number}"、"%{number} %{subtitle}"（「00007 父の教え.cbz」这类章节号）
 * 2. 未命中时回退到内置启发式规则（兼容原 extractSequenceNumber 行为）
 *
 * volume 为空或不合法时 volumeNum 返回 null（上层将 number/numberSort 置 0）
 */

const NUMERIC_TOKEN_RE = /^number$/i

/** 内置启发式规则（按序尝试，半角化后执行） */
const HEURISTICS = [
  // "After Vol.N" 特殊卷：编号 + 10000（保留原有约定）
  { pattern: /^after\s+vol\.?\s*(\d+)/i, transform: n => n + 10000, name: 'afterVol' },
  // "Vol.01" / "vol 1"
  { pattern: /^vol\.?\s*(\d+)/i, transform: n => n, name: 'volPrefix' },
  // 以括号卷标结尾："XXX (3)"
  { pattern: /\(\s*(\d+)\s*\)\s*$/, transform: n => n, name: 'parenSuffix' },
  // "第3巻" / "第 3 卷"
  { pattern: /第\s*(\d+)\s*[巻卷]\s*$/, transform: n => n, name: 'daiMaki' },
  // "XXX 3巻"
  { pattern: /(\d+)\s*[巻卷]\s*$/, transform: n => n, name: 'makiSuffix' },
  // 数字开头："3 XXX"
  { pattern: /^(\d+)\s+\S/, transform: n => n, name: 'leadingNumber' },
  // 纯数字
  { pattern: /^(\d+)$/, transform: n => n, name: 'bareNumber' },
]

function findNumericToken (tokens) {
  return tokens.find(t => t.type === 'token' && NUMERIC_TOKEN_RE.test(t.name))
}

/**
 * 校验卷号字符串是否合法（正整数）
 * @param {string} volume
 * @returns {number|null}
 */
export function toValidVolume (volume) {
  const n = parseInt(volume, 10)
  return Number.isFinite(n) && n > 0 ? n : null
}

/**
 * 从 Komga 书籍名 / 章节名中解析卷号
 * @param {string} input 书籍名（如 "Vol.01.cbz"、"3 银河英雄传说"）
 * @param {string[]} [templates] 用户声明的模板数组（按序尝试）
 * @returns {{ volume: string|null, volumeNum: number|null, matched: string|null, subtitle: string }}
 *          volume 保留零填充原文；volumeNum 为数值；matched 为命中的模板或规则名
 */
export function parseVolume (input, templates = []) {
  if (typeof input !== 'string' || input.trim() === '') {
    return { volume: null, volumeNum: null, matched: null, subtitle: '' }
  }

  // 1. 用户声明模板：首个含数字 token 且匹配成功的模板生效
  for (const template of templates) {
    const tokens = tokenize(template)
    const numericToken = findNumericToken(tokens)
    if (numericToken === undefined) continue

    const result = scanInput(input, tokens)
    if (!result.matched) continue

    const volume = result.values[numericToken.name]
    if (volume === undefined) continue

    const volumeNum = toValidVolume(volume)
    if (volumeNum === null) {
      // 模板命中但卷号不合法（如 "Vol.0"）：按规则置空，上层置 0
      return { volume, volumeNum: null, matched: template, subtitle: result.rest }
    }

    return { volume, volumeNum, matched: template, subtitle: result.rest }
  }

  // 2. 内置启发式（半角化并去掉文件扩展名后执行）
  //    扩展名仅按字母匹配，避免把 "vol.5" 中的 ".5" 误当扩展名剥离
  const text = convertFullToHalf(input).replace(/\.[a-zA-Z]{1,5}$/, '')

  for (const { pattern, transform, name } of HEURISTICS) {
    const m = pattern.exec(text)
    if (!m) continue

    const volumeNum = toValidVolume(m[1])
    return {
      volume: m[1],
      volumeNum: volumeNum === null ? null : transform(volumeNum),
      matched: name,
      subtitle: '',
    }
  }

  return { volume: null, volumeNum: null, matched: null, subtitle: '' }
}

/**
 * 解析「标题 + 卷标 + 子标题」混杂的数据源标题
 * （Bangumi / MADB 等来源的条目名，如 "かぐや様は告らせたい (3) 特装版"）
 *
 * 使用与 TOKEN 扫描器相同的一组内置模板进行拆解；
 * 未命中任何模板时视为无卷标的纯标题
 *
 * @param {string} input 条目标题
 * @returns {{ series: string, volume: string|null, volumeNum: number|null, subtitle: string }}
 */
const SERIES_TITLE_TEMPLATES = [
  '%{series} (%{number})',
  '%{series}(%{number})',
  '%{series} [%{number}]',
  '%{series}[%{number}]',
  '%{series} 第%{number}巻',
  '%{series} 第%{number}卷',
  '%{series}第%{number}巻',
  '%{series}第%{number}卷',
  '%{series} Vol.%{number}',
  '%{series}Vol.%{number}',
  '%{series} %{number}巻',
  '%{series} %{number}卷',
  '%{series}%{number}巻',
  '%{series} %{number}',
  // 章节号形式：「00007 父の教え」→ series=父の教え, number=00007
  '%{number} %{series}',
]

export function parseSeriesTitle (input) {
  const fallback = { series: input ?? '', volume: null, volumeNum: null, subtitle: '' }
  if (typeof input !== 'string' || input.trim() === '') {
    return { series: '', volume: null, volumeNum: null, subtitle: '' }
  }

  for (const template of SERIES_TITLE_TEMPLATES) {
    const result = scanInput(input, tokenize(template))
    if (!result.matched) continue

    const volume = result.values.number
    if (volume === undefined) continue

    return {
      series: (result.values.series ?? '').trim(),
      volume,
      volumeNum: toValidVolume(volume),
      subtitle: result.rest,
    }
  }

  return fallback
}
