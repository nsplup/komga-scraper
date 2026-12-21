import { join } from 'node:path'
import { readdirSync, existsSync, readFileSync } from 'node:fs'

import rootPath from '../utils/paths.js'
import isNonEmptyString from '../utils/isNonEmptyString.js'
import { normalizeStr } from '../utils/normalizeStr.js'
import { createLogger } from '../utils/logger.js'
import { parseComicInfo } from './parseComicRackXML.js'
import { parseAuthor, dedupeAuthors } from '../metadata/authors.js'

const log = createLogger('Manual')
const MANUAL_DIR = join(rootPath, 'Manual')

/**
 * Manual Provider：读取用户手动维护的 ComicRack XML
 *
 * 与其他 Provider 一致参与回退链（按配置声明顺序决定优先级），
 * 命中后返回系列级数据（title / summary / authors / tags / status）
 */

/** ComicInfo.Status → Komga 系列状态（Unknown / 未声明返回 undefined 不参与拼装） */
const COMIC_STATUS_MAP = new Map([
  ['ongoing', 'ONGOING'],
  ['completed', 'ENDED'],
  ['hiatus', 'HIATUS'],
  ['cancelled', 'ABANDONED'],
  ['abandoned', 'ABANDONED'],
])

function toKomgaStatus (value) {
  if (typeof value !== 'string') return undefined
  return COMIC_STATUS_MAP.get(value.toLowerCase().trim()) ?? undefined
}

/** 定位与系列名同名的 XML（精确文件名优先，归一化名比对兜底） */
function locateXml (keyword) {
  const exactPath = join(MANUAL_DIR, `${keyword}.xml`)
  if (existsSync(exactPath)) return exactPath

  // 目录不存在或无匹配条目时静默失败（不打扰日志）
  try {
    const normKeyword = normalizeStr(keyword)
    for (const entry of readdirSync(MANUAL_DIR)) {
      if (!entry.toLowerCase().endsWith('.xml')) continue
      if (normalizeStr(entry.replace(/\.xml$/i, '')) === normKeyword) {
        return join(MANUAL_DIR, entry)
      }
    }
  } catch {
    return null
  }
  return null
}

function normalizeAuthors (input) {
  if (typeof input !== 'string') return []
  return dedupeAuthors(
    input.split(/,\s*/)
      .filter(isNonEmptyString)
      .flatMap(raw => parseAuthor(raw))
  )
}

/**
 * @param {string} keyword Komga 系列名
 * @returns {{series: object|null, volumes: Map}|null}
 */
export default async function searchManual (keyword) {
  const xmlPath = locateXml(keyword)
  if (xmlPath === null) return null

  let comicInfo
  try {
    comicInfo = parseComicInfo(readFileSync(xmlPath))
  } catch (error) {
    // 文件存在但读取/解析失败：照常输出日志
    log.warn(`读取或解析 '${xmlPath}' 时出现错误: ${error.message}`)
    return null
  }

  const { title, description, author, genre, status: comicStatus } = comicInfo

  // 标题归一化比对，避免误命中
  if (normalizeStr(title) !== normalizeStr(keyword)) {
    return null
  }

  log.debug(`命中手动数据: '${xmlPath}'`)

  return {
    series: {
      title,
      summary: description,
      status: toKomgaStatus(comicStatus),
      authors: normalizeAuthors(author),
      tags: typeof genre === 'string' && genre.trim() !== ''
        ? genre.split(/,\s*/).filter(isNonEmptyString)
        : undefined,
    },
    volumes: new Map(),
  }
}
