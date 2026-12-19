import { createLogger } from '../utils/logger.js'

const log = createLogger('Authors')

/** 环境变量 AUTHORS_DEBUG=1 时输出解析过程调试日志（默认关闭，零开销） */
const DEBUG = ['1', 'true', 'yes', 'on'].includes(
  String(process.env.AUTHORS_DEBUG ?? '').toLowerCase()
)

function dbg (msg) {
  if (DEBUG) log.warn(`[authors:debug] ${msg}`)
}

/** Komga 作者角色常量 */
export const AUTHOR_ROLES = {
  WRITER: 'WRITER',
  PENCILLER: 'PENCILLER',
}

const WRITER_WORDS = new Set([
  '著', '作', '作者', '原著', '原作', '脚本', '编剧', '編劇', '故事', '文', '执笔', '執筆',
  '構成', '构成', '作詞', '作词', '原作者', '小说', '小説', '監修', '监修', '原案',
  'キャラクター原案', 'ネーム', '翻訳', '翻译', '譯', '訳', '編集', '编辑', '企画', '企划',
  'story', 'writer', 'original', 'author', 'scenario', 'character design',
])

const PENCILLER_WORDS = new Set([
  '画', '作画', '绘画', '繪畫', '绘', '插畫', '插画', '漫画', '漫畫', 'イラスト', '作畫',
  'カバーデザイン', 'カバーアート', 'カバ－', 'デザイン', 'カバー', 'ゲスト', '彩色',
  'art', 'illustrator', 'illustration', 'artist', 'draw', 'drawing', 'cover',
])

/** 角色词 → Komga 角色（精确匹配优先，多字词优先于单字词） */
function resolveRole (roleWord) {
  const word = roleWord.toLowerCase().trim()

  if (WRITER_WORDS.has(word)) return AUTHOR_ROLES.WRITER
    if (PENCILLER_WORDS.has(word)) return AUTHOR_ROLES.PENCILLER

      const ordered = [...WRITER_WORDS, ...PENCILLER_WORDS].sort((a, b) => b.length - a.length)
      for (const candidate of ordered) {
        if (word.includes(candidate)) {
          return WRITER_WORDS.has(candidate) ? AUTHOR_ROLES.WRITER : AUTHOR_ROLES.PENCILLER
        }
      }
      dbg(`  resolveRole: ${JSON.stringify(roleWord)} 未识别，默认 WRITER`)
      return AUTHOR_ROLES.WRITER
}

/** 判断括号内容是否为角色词（≤10 字符且命中词表） */
function isRoleWord (word) {
  if (!word || word.length > 10) return false
    // 含任何括号变体一律不是角色词：防止 "[著" 这类半个括号被 includes 误判
    if (/[[\](){}（）〔〕｛｝［］]/.test(word)) return false
      return [...WRITER_WORDS, ...PENCILLER_WORDS].some(w => word.toLowerCase().includes(w))
}

/**
 * 剥离前缀形式的角色标记：[著]、〔作画〕、（原作）、[[著]] 等
 * 支持最多一层嵌套（如 "[著]車王" 与 "[[著]]車王"）。
 */
function stripPrefixRole (input) {
  let rest = input
  const roles = []
  // 循环剥离：可能存在叠加（如 "[著][画]姓名"）
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const m = /^[\s\u3000]*[\[〔｛\(\（{]\s*[\[〔｛\(\（{]?\s*([^\[\](){}（）〔〕｛｝［］]{1,10})\s*[\]〕｝\)）}]{1,2}\s*/.exec(rest)
    if (!m) break
      if (!isRoleWord(m[1])) {
        dbg(`  stripPrefixRole: 括号内容 ${JSON.stringify(m[1])} 不是角色词（未剥离）`)
        break
      }
      roles.push(m[1])
      rest = rest.slice(m[0].length)
    }
    return { roles, rest }
  }

  /**
   * 剥离结尾形式的角色标记："(著)"、"（作画）"、"[漫画]"、"[[著]]" 等
   * 支持最多一层嵌套。
   */
  function stripSuffixRole (input) {
    let rest = input
    const roles = []
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const m = /[\s\u3000]*[\[〔｛\(\（{]\s*[\[〔｛\(\（{]?\s*([^\[\](){}（）〔〕｛｝［］]{1,10})\s*[\]〕｝\)）}]{1,2}\s*$/.exec(rest)
      if (!m) break
        if (!isRoleWord(m[1])) {
          dbg(`  stripSuffixRole: 括号内容 ${JSON.stringify(m[1])} 不是角色词（未剥离）`)
          break
        }
        roles.unshift(m[1])
        rest = rest.slice(0, m.index)
      }
      return { roles, rest }
    }

    /** 剥离冒号形式："作者：XXX"、"作画: XXX" */
    function stripColonRole (input) {
      const m = /^[\s\u3000]*([^\s\u3000：:]{1,10})\s*[：:]\s*(.+)$/.exec(input)
      if (m && isRoleWord(m[1])) {
        return { role: m[1], rest: m[2] }
      }
      return null
    }

    /**
     * 解析原始作者字符串
     * @param {string} raw
     * @param {string} [defaultRole]
     * @returns {Array<{name: string, role: string}>}
     */
    export function parseAuthor (raw, defaultRole = AUTHOR_ROLES.WRITER) {
      dbg(`parseAuthor 输入: raw=${JSON.stringify(raw)} defaultRole=${defaultRole}`)

      if (typeof raw !== 'string') {
        dbg(`parseAuthor 输出: [] (非字符串)`)
        return []
      }

      const parts = raw.split(/[,，、]/).map(p => p.trim()).filter(p => p !== '')
      if (parts.length > 1) {
        dbg(`  逗号/顿号分隔: ${JSON.stringify(parts)}`)
        return parts.flatMap(part => parseAuthor(part, defaultRole))
      }

      let text = raw.trim()
      if (text === '') {
        dbg(`parseAuthor 输出: [] (空串)`)
        return []
      }

      const roles = []

      const colon = stripColonRole(text)
      if (colon) {
        dbg(`  冒号剥离: role=${JSON.stringify(colon.role)} rest=${JSON.stringify(colon.rest)}`)
        roles.push(colon.role)
        text = colon.rest
      }

      const prefix = stripPrefixRole(text)
      if (prefix.roles.length > 0) {
        dbg(`  前缀剥离: roles=${JSON.stringify(prefix.roles)} rest=${JSON.stringify(prefix.rest)}`)
        roles.push(...prefix.roles)
        text = prefix.rest
      }

      const suffix = stripSuffixRole(text)
      if (suffix.roles.length > 0) {
        dbg(`  后缀剥离: roles=${JSON.stringify(suffix.roles)} rest=${JSON.stringify(suffix.rest)}`)
        roles.push(...suffix.roles)
        text = suffix.rest
      }

      const beforeClean = text
      text = text.replace(/^[\s／/・·、,，;；]+|[\s／/・·、,，;；]+$/g, '').trim()
      if (beforeClean !== text) {
        dbg(`  首尾分隔符清理: ${JSON.stringify(beforeClean)} → ${JSON.stringify(text)}`)
      }
      if (text === '') {
        dbg(`parseAuthor 输出: [] (剥离后为空)`)
        return []
      }

      const role = roles.length > 0
      ? (roles.every(r => resolveRole(r) === AUTHOR_ROLES.PENCILLER)
      ? AUTHOR_ROLES.PENCILLER
      : AUTHOR_ROLES.WRITER)
      : defaultRole

      dbg(`parseAuthor 输出: ${JSON.stringify({ name: text, role })} (中间 roles=${JSON.stringify(roles)})`)

      return [{ name: text, role }]
    }

    /**
     * 去除 CJK 字符相邻的空白（「坂野 杏梨」→「坂野杏梨」），保留英文单词间空格。
     */
    function normalizeCjkName (name) {
      return name.replace(
        /(?<=[\u3000-\u9FFF\uF900-\uFAFF])\s+|\s+(?=[\u3000-\u9FFF\uF900-\uFAFF])/g,
                          ''
      )
    }

    /**
     * 剥离 NDL 付記事項式的出版年后缀（「まるまるpub. 2026」→「まるまる」）。
     */
    function stripPubYear (name) {
      return name.replace(/\s*,?\s*pub\.?\s*\d{4}\s*$/i, '').trim()
    }

    /**
     * 作者去重：
     * - 角色全部拉平为 WRITER
     * - 去重键为去除全部空白后的名字
     * - CJK 空格规范化 + 剥离 NDL pub. 年份
     */
    export function dedupeAuthors (authors) {
      const inputList = authors ?? []
      if (DEBUG) {
        dbg(`dedupeAuthors 输入 (${inputList.length}): ${JSON.stringify(
          inputList.map(a => ({ name: a?.name, role: a?.role }))
        )}`)
      }

      const seen = new Set()
      const result = []
      for (const author of inputList) {
        if (!author || typeof author.name !== 'string' || author.name.trim() === '') continue
          const name = normalizeCjkName(stripPubYear(author.name.trim()))
          if (name === '') continue
            const key = name.replace(/[\s\u3000]+/g, '').toLowerCase()
            if (seen.has(key)) {
              dbg(`  dedupeAuthors: 丢弃重复 ${JSON.stringify(name)}（key=${JSON.stringify(key)}）`)
              continue
            }
            seen.add(key)
            result.push({ name, role: AUTHOR_ROLES.WRITER })
      }

      if (DEBUG) {
        dbg(`dedupeAuthors 输出 (${result.length}): ${JSON.stringify(result.map(a => a.name))}`)
      }

      return result
    }

    /**
     * 标签去重（trim + 空串过滤 + 重复合并，大小写不敏感）
     */
    export function dedupeTags (tags) {
      const seen = new Set()
      const result = []
      for (const tag of tags ?? []) {
        if (typeof tag !== 'string') continue
          const trimmed = tag.trim()
          if (trimmed === '') continue
            const key = trimmed.toLowerCase()
            if (seen.has(key)) continue
              seen.add(key)
              result.push(trimmed)
      }
      return result
    }
