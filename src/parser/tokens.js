import { convertFullToHalf } from '../utils/normalizeStr.js'

/**
 * TOKEN 扫描器
 *
 * 模板由「固定文本（LITERAL）」与「%{token}（TOKEN）」交替构成。
 * 例如模板 "Vol.%{volume}" 会词法扫描为：
 *   [ LITERAL("Vol."), TOKEN("volume") ]
 *
 * 匹配规则：
 * - LITERAL：大小写不敏感、全角不敏感的精确匹配
 * - 数字 TOKEN（number）：匹配一段连续数字（全角自动转半角），保留零填充原文
 * - 文本 TOKEN：懒惰匹配，消费到下一个 LITERAL 之前；若为最后一个 token 则消费至末尾
 * - 模板末尾剩余未匹配的输入作为 rest（子标题）返回
 */

/** 视为数字的 token 名称 */
export const NUMERIC_TOKENS = new Set(['number'])

const TOKEN_PATTERN = /%\{([^}]+)\}/g

/**
 * 将模板字符串词法扫描为 token 流
 * @param {string} template
 * @returns {Array<{type:'literal', value:string} | {type:'token', name:string}>}
 */
export function tokenize (template) {
  const tokens = []
  let lastIndex = 0

  for (const match of template.matchAll(TOKEN_PATTERN)) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'literal', value: template.slice(lastIndex, match.index) })
    }
    tokens.push({ type: 'token', name: match[1].trim() })
    lastIndex = match.index + match[0].length
  }

  if (lastIndex < template.length) {
    tokens.push({ type: 'literal', value: template.slice(lastIndex) })
  }

  return tokens
}

/**
 * 使用 token 流扫描输入字符串，提取各 token 对应的值
 * 匹配在半角化后的副本上进行，提取值同样来自半角化文本
 *
 * @param {string} input 输入字符串（如 Komga 章节名或数据源标题）
 * @param {Array} tokens tokenize() 的输出
 * @returns {{ matched: boolean, values: Record<string,string>, rest: string }}
 *          matched 为 false 时 values/rest 无意义
 */
export function scanInput (input, tokens) {
  if (typeof input !== 'string') {
    return { matched: false, values: {}, rest: '' }
  }

  const text = convertFullToHalf(input)
  const lowerText = text.toLowerCase()
  const values = {}
  let pos = 0

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]

    if (token.type === 'literal') {
      const lit = token.value.toLowerCase()
      if (lowerText.slice(pos, pos + lit.length) !== lit) {
        return { matched: false, values: {}, rest: '' }
      }
      pos += lit.length
      continue
    }

    // token
    const name = token.name
    if (NUMERIC_TOKENS.has(name.toLowerCase())) {
      const m = /^\d+/.exec(text.slice(pos))
      if (!m) {
        return { matched: false, values: {}, rest: '' }
      }
      values[name] = m[0]
      pos += m[0].length
    } else {
      // 文本 token：消费到下一个 literal 之前（懒惰）
      const nextLiteral = tokens.slice(i + 1).find(t => t.type === 'literal')
      if (nextLiteral) {
        const idx = lowerText.indexOf(nextLiteral.value.toLowerCase(), pos)
        if (idx === -1) {
          return { matched: false, values: {}, rest: '' }
        }
        values[name] = text.slice(pos, idx)
        pos = idx
      } else {
        values[name] = text.slice(pos)
        pos = text.length
      }
    }
  }

  return { matched: true, values, rest: text.slice(pos).trim() }
}
