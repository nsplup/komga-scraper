import { createLogger } from '../utils/logger.js'

const log = createLogger('Authors')

/** Komga 作者角色常量 */
export const AUTHOR_ROLES = {
  WRITER: 'WRITER',
  PENCILLER: 'PENCILLER',
}

/** 合法 WRITER 角色词 */
const WRITER_ROLE_WORDS = new Set([
  '著', '作', '作者', '原著', '原作', '脚本', '编剧', '編劇', '故事', '文',
  '执笔', '執筆', '構成', '构成', '作詞', '作词', '原作者',
  '原案', 'キャラクター原案', 'ネーム',
  '小说', '小説',
  'story', 'writer', 'original', 'author', 'scenario',
])

/** 合法 PENCILLER 角色词 */
const PENCILLER_ROLE_WORDS = new Set([
  '画', '作画', '绘画', '繪畫', '绘', '插畫', '插画', '漫画', '漫畫',
  'イラスト', '作畫',
  'art', 'illustrator', 'illustration', 'artist', 'draw', 'drawing',
])

/** 非法角色词：命中且无合法角色时整条丢弃 */
const IGNORED_ROLE_WORDS = new Set([
  '翻訳', '翻译', '譯', '訳',
  '編集', '编辑',
  '企画', '企划',
  '監修', '监修',
  '装丁', '装幀', '装帧', '装帧设计', '封面设计',
  'ブックデザイン', 'デザイン',
  'カバーデザイン', 'カバーアート', 'カバー', 'カバ－',
  'character design', 'cover', 'cover design',
  '彩色', 'color', 'coloring',
  'ゲスト', 'guest',
])

/** 括号对映射 */
const BRACKET_PAIRS = {
  '[': ']', '〔': '〕', '｛': '｝', '(': ')', '（': '）', '{': '}',
  '［': '］', '【': '】', '《': '》', '〈': '〉', '「': '」', '『': '』',
}

const ALL_ROLE_ENTRIES = [
  ...[...WRITER_ROLE_WORDS].map(w => ({ word: w, role: AUTHOR_ROLES.WRITER, ignored: false })),
  ...[...PENCILLER_ROLE_WORDS].map(w => ({ word: w, role: AUTHOR_ROLES.PENCILLER, ignored: false })),
  ...[...IGNORED_ROLE_WORDS].map(w => ({ word: w, role: null, ignored: true })),
].sort((a, b) => {
  if (b.word.length !== a.word.length) return b.word.length - a.word.length
  return Number(a.ignored) - Number(b.ignored)
})

function resolveRole(word) {
  const lower = word.toLowerCase().trim()
  if (WRITER_ROLE_WORDS.has(lower)) return { role: AUTHOR_ROLES.WRITER, ignored: false }
  if (PENCILLER_ROLE_WORDS.has(lower)) return { role: AUTHOR_ROLES.PENCILLER, ignored: false }
  if (IGNORED_ROLE_WORDS.has(lower)) return { role: null, ignored: true }
  for (const entry of ALL_ROLE_ENTRIES) {
    if (entry.word && lower.includes(entry.word.toLowerCase())) {
      return { role: entry.role, ignored: entry.ignored }
    }
  }
  return { role: null, ignored: false }
}

function stripBrackets(text) {
  const state = { roles: [], ignored: false }
  let result = ''
  let i = 0
  while (i < text.length) {
    const open = text[i]
    const close = BRACKET_PAIRS[open]
    if (close) {
      let depth = 0
      let j = i
      let matched = false
      for (; j < text.length; j++) {
        if (text[j] === open) depth++
        else if (text[j] === close) {
          depth--
          if (depth === 0) { matched = true; break }
        }
      }
      if (matched) {
        const content = text.slice(i + 1, j)
        log.debug(`  括号组: open=${JSON.stringify(open)} content=${JSON.stringify(content)}`)
        collectRoles(content, state)
        i = j + 1
        continue
      }
    }
    result += open
    i++
  }
  return { name: result, roles: state.roles, ignored: state.ignored }
}

function collectRoles(content, state) {
  const nested = stripBrackets(content)
  state.roles.push(...nested.roles)
  if (nested.ignored) state.ignored = true

  const parts = nested.name.split(/[・·、,，;；\/／\s\u3000]+/).map(s => s.trim()).filter(Boolean)
  for (const part of parts) {
    const info = resolveRole(part)
    if (info.role) {
      log.debug(`    角色词命中: ${JSON.stringify(part)} → ${info.role}`)
      state.roles.push(info.role)
    } else if (info.ignored) {
      log.debug(`    非法角色词: ${JSON.stringify(part)}`)
      state.ignored = true
    } else {
      log.debug(`    非角色内容忽略: ${JSON.stringify(part)}`)
    }
  }
}

function stripColonRole(input) {
  const m = /^[\s\u3000]*([^\s\u3000：:]{1,10})\s*[：:]\s*(.+)$/.exec(input)
  if (m) {
    const info = resolveRole(m[1])
    if (info.role || info.ignored) {
      return { role: info.role, ignored: info.ignored, rest: m[2] }
    }
  }
  return null
}

export function parseAuthor(raw, defaultRole = AUTHOR_ROLES.WRITER) {
  log.debug(`parseAuthor 输入: raw=${JSON.stringify(raw)} defaultRole=${defaultRole}`)

  if (typeof raw !== 'string') {
    log.debug(`parseAuthor 输出: [] (非字符串)`)
    return []
  }

  const parts = raw.split(/[,，、]/).map(p => p.trim()).filter(p => p !== '')
  if (parts.length > 1) {
    log.debug(`  逗号/顿号分隔: ${JSON.stringify(parts)}`)
    return parts.flatMap(part => parseAuthor(part, defaultRole))
  }

  let text = raw.trim()
  if (text === '') {
    log.debug(`parseAuthor 输出: [] (空串)`)
    return []
  }

  const roles = []
  let ignored = false

  const colon = stripColonRole(text)
  if (colon) {
    if (colon.ignored) {
      log.debug(`  冒号剥离: 非法角色 → 丢弃整条`)
      return []
    }
    log.debug(`  冒号剥离: role=${JSON.stringify(colon.role)} rest=${JSON.stringify(colon.rest)}`)
    roles.push(colon.role)
    text = colon.rest
  }

  const bracket = stripBrackets(text)
  log.debug(`  括号剥离: name=${JSON.stringify(bracket.name)} roles=${JSON.stringify(bracket.roles)} ignored=${bracket.ignored}`)
  roles.push(...bracket.roles)
  if (bracket.ignored) ignored = true
  text = bracket.name

  const beforeClean = text
  text = text.replace(/^[\s／/・·、,，;；]+|[\s／/・·、,，;；]+$/g, '').trim()
  if (beforeClean !== text) {
    log.debug(`  首尾分隔符清理: ${JSON.stringify(beforeClean)} → ${JSON.stringify(text)}`)
  }
  if (text === '') {
    log.debug(`parseAuthor 输出: [] (剥离后为空)`)
    return []
  }

  if (ignored && roles.length === 0) {
    log.debug(`parseAuthor 输出: [] (仅非法角色，整条丢弃)`)
    return []
  }

  const role = roles.length > 0
    ? (roles.every(r => r === AUTHOR_ROLES.PENCILLER)
      ? AUTHOR_ROLES.PENCILLER
      : AUTHOR_ROLES.WRITER)
    : defaultRole

  log.debug(`parseAuthor 输出: ${JSON.stringify({ name: text, role })}`)
  return [{ name: text, role }]
}

function normalizeCjkName(name) {
  return name.replace(
    /(?<=[\u3000-\u9FFF\uF900-\uFAFF])\s+|\s+(?=[\u3000-\u9FFF\uF900-\uFAFF])/g,
    ''
  )
}

function stripPubYear(name) {
  return name.replace(/\s*,?\s*pub\.?\s*\d{4}\s*$/i, '').trim()
}

export function dedupeAuthors(authors) {
  const inputList = authors ?? []
  log.debug(`dedupeAuthors 输入 (${inputList.length}): ${JSON.stringify(
    inputList.map(a => ({ name: a?.name, role: a?.role }))
  )}`)

  const seen = new Set()
  const result = []
  for (const author of inputList) {
    if (!author || typeof author.name !== 'string' || author.name.trim() === '') continue
    const name = normalizeCjkName(stripPubYear(author.name.trim()))
    if (name === '') continue
    const key = name.replace(/[\s\u3000]+/g, '').toLowerCase()
    if (seen.has(key)) {
      log.debug(`  dedupeAuthors: 丢弃重复 ${JSON.stringify(name)}（key=${JSON.stringify(key)}）`)
      continue
    }
    seen.add(key)
    result.push({ name, role: AUTHOR_ROLES.WRITER })
  }

  log.debug(`dedupeAuthors 输出 (${result.length}): ${JSON.stringify(result.map(a => a.name))}`)

  return result
}

export function dedupeTags(tags) {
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