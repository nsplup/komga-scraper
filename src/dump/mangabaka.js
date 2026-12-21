import { createWriteStream, renameSync, rmSync, existsSync } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { DatabaseSync } from 'node:sqlite'
import unzipper from 'unzipper'

import config from '../config/index.js'
import { requestJSON, downloadToFile, verifyFileSha256 } from '../utils/http.js'
import isNonEmptyString from '../utils/isNonEmptyString.js'
import { createLogger } from '../utils/logger.js'
import { normalizeStr } from '../utils/normalizeStr.js'
import { dataPath, greedyLikePattern } from './store.js'
import { normalizeReleaseDate } from '../utils/date.js'
import { getDumpInfo, setDumpInfo } from './registry.js'
import { AUTHOR_ROLES, parseAuthor, dedupeAuthors, dedupeTags } from '../metadata/authors.js'

const log = createLogger('MangaBaka')

const MANIFEST_URL = 'https://api.mangabaka.org/v2/database/manifest.json'
const DATABASE_BASE = 'https://api.mangabaka.org/v2/database/'
const DUMP_DIR = 'MangaBaka'
const SQLITE_NAME = 'series.sqlite'
const TITLE_INDEX_TABLE = 'series_title_index'

let dbConnection = null
let dbColumns = null

/**
 * MangaBaka dump Provider
 *
 * dump：manifest.json → 最新日 series.v2.<date>.zip（sha256 校验）
 *       → zip 内即为 series.sqlite，直接落位使用（无需转换）
 *       → 落位后额外建立 series_title_index（归一化标题索引表）
 * 查表：贪婪化 LIKE 缩小候选（在索引表的归一化列上）→ 归一化精确匹配
 *       列名从 PRAGMA table_info 动态获取，兼容 schema 变化
 */

function db () {
  if (dbConnection === null) {
    const path = dataPath(DUMP_DIR, SQLITE_NAME)
    if (!existsSync(path)) {
      log.warn(`MangaBaka 数据库不存在: ${path}，请先执行 --update mangabaka`)
      return null
    }
    dbConnection = new DatabaseSync(path, { readOnly: true })
    dbColumns = dbConnection.prepare('PRAGMA table_info(series)').all().map(c => c.name)
  }
  return dbConnection
}

/**
 * 从数组字符串列收集字段值（authors / artists 为 JSON 数组字符串）
 */
function parseJsonArray (value) {
  if (typeof value !== 'string' || value.trim() === '') return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.filter(v => typeof v === 'string') : []
  } catch {
    return []
  }
}

/** MangaBaka 状态 → Komga 系列状态 */
const STATUS_MAP = new Map([
  ['releasing', 'ONGOING'],
  ['ongoing', 'ONGOING'],
  ['completed', 'ENDED'],
  ['hiatus', 'HIATUS'],
  ['cancelled', 'ABANDONED'],
  ['discontinued', 'ABANDONED'],
])

function toKomgaStatus (value) {
  if (typeof value !== 'string') return undefined
  return STATUS_MAP.get(value.toLowerCase().trim()) ?? undefined
}

/** 选择展示标题：优先 native，其次首个主标题 */
function pickDisplayTitle (titles) {
  const native = titles.find(t => JSON.parse(t.traits ?? '[]').includes('native'))
  if (native?.title) return native.title
  const primary = titles.find(t => t.is_primary)
  return primary?.title ?? titles[0]?.title ?? null
}

/**
 * 构建标题索引表（归一化标题 → series_id）
 *
 * 更新阶段一次性把 series_titles 里所有语言 / 别名标题都归一化落库，
 * 让查表侧可以像 Bangumi 一样在归一化列上做 LIKE + 精确匹配，
 * 不受原文全角/半角、标点、大小写差异的影响。
 */
function buildTitleIndex (dbPath) {
  const database = new DatabaseSync(dbPath)
  try {
    // 转换期间关闭同步并使用内存回滚日志，加速批量写入
    database.exec('PRAGMA journal_mode = MEMORY; PRAGMA synchronous = OFF;')

    database.exec(`
      DROP TABLE IF EXISTS ${TITLE_INDEX_TABLE};
      CREATE TABLE ${TITLE_INDEX_TABLE} (
        series_id INTEGER NOT NULL,
        norm TEXT NOT NULL
      );
    `)

    const rows = database.prepare('SELECT series_id, title FROM series_titles').all()
    const insert = database.prepare(
      `INSERT INTO ${TITLE_INDEX_TABLE} (series_id, norm) VALUES (?, ?)`
    )

    const seen = new Set()
    let count = 0
    database.exec('BEGIN TRANSACTION;')
    for (const row of rows) {
      if (typeof row.title !== 'string' || row.title.trim() === '') continue
      const norm = normalizeStr(row.title)
      if (norm === '') continue
      // 同一系列下可能有多个原文不同、归一化后相同的标题
      const key = `${row.series_id}\u0000${norm}`
      if (seen.has(key)) continue
      seen.add(key)
      insert.run(row.series_id, norm)
      count += 1
      if (count % 5000 === 0) database.exec('COMMIT; BEGIN TRANSACTION;')
    }
    database.exec('COMMIT;')
    database.exec(`CREATE INDEX idx_${TITLE_INDEX_TABLE}_norm ON ${TITLE_INDEX_TABLE} (norm);`)

    log.info(`MangaBaka 标题索引构建完成，共 ${count} 条`)
  } finally {
    database.close()
  }
}

/**
 * 查表：贪婪化 LIKE 缩小候选（索引表存的是归一化标题）→ 归一化精确匹配
 * @param {string} keyword Komga 系列名
 * @returns {{series: object|null, volumes: Map}|null}
 */
export async function search (keyword, ctx) {
  const database = db()
  if (database === null) return null

  const pattern = greedyLikePattern(keyword)
  if (pattern === null) return null
  const normalizedKeyword = normalizeStr(keyword)

  // 0. 兼容尚未重建索引的旧库
  const hasIndex = database
    .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(TITLE_INDEX_TABLE) !== undefined

  // 1. 贪婪化缩小候选（在归一化标题上做 LIKE）
  // 2. 归一化精确匹配（任一语言/别名标题归一化后相等即命中）
  let matchedId
  if (hasIndex) {
    const candidates = database
      .prepare(`SELECT series_id, norm FROM ${TITLE_INDEX_TABLE} WHERE norm LIKE ?`)
      .all(pattern)
    matchedId = candidates.find(row => row.norm === normalizedKeyword)?.series_id
  } else {
    log.warn(`${TITLE_INDEX_TABLE} 表不存在，退回实时归一化；建议重新执行 --update mangabaka`)
    const candidates = database
      .prepare('SELECT series_id, title FROM series_titles')
      .all()
      .map(row => ({ series_id: row.series_id, norm: normalizeStr(row.title) }))
    matchedId = candidates.find(row => row.norm === normalizedKeyword)?.series_id
  }

  if (matchedId === undefined) {
    log.debug(`未找到匹配条目: '${keyword}'`)
    return null
  }

  // 3. 取系列与关联数据
  const row = database.prepare('SELECT * FROM series WHERE id = ?').get(matchedId)
  if (!row) return null

  const titles = database.prepare('SELECT * FROM series_titles WHERE series_id = ?').all(matchedId)
  // 标签限定为 Genres 类型（tags.is_genre = 1）
  const tags = database.prepare(`
    SELECT tags.name FROM series_tags JOIN tags ON tags.id = series_tags.tag_id
    WHERE series_tags.series_id = ? AND tags.is_genre = 1 AND series_tags.is_spoiler = 0
    ORDER BY series_tags.position
  `).all(matchedId).map(r => r.name)

  const authors = [
    ...parseJsonArray(row.authors).flatMap(raw => parseAuthor(raw, AUTHOR_ROLES.WRITER)),
    ...parseJsonArray(row.artists).flatMap(raw => parseAuthor(raw, AUTHOR_ROLES.PENCILLER)),
  ]

  const series = {
    title: pickDisplayTitle(titles) ?? row.canonical_url,
    summary: typeof row.description === 'string' ? row.description : '',
    authors: dedupeAuthors(authors),
    tags: dedupeTags(tags),
    status: toKomgaStatus(row.status),
    releaseDate: normalizeReleaseDate(row.published_start_date),
    links: row.canonical_url ? [{ label: 'MangaBaka', url: row.canonical_url }] : undefined,
  }

  log.debug(`命中系列级数据: '${keyword}'`)
  return { series, volumes: new Map() }
}

export async function update (options = {}) {
  const { request } = config
  const policy = { timeout: request.timeout, retries: request.retries }

  const manifest = await requestJSON(MANIFEST_URL, { headers: { Accept: 'application/json' } }, policy)
  const latest = Array.isArray(manifest?.days) ? manifest.days[0] : null
  if (!latest || !isNonEmptyString(latest.date) || !Array.isArray(latest.files) || latest.files.length === 0) {
    throw new Error('manifest.json 格式非法')
  }

  const info = options.force === true ? null : getDumpInfo('mangabaka')
  if (info && info.source === latest.date) {
    return { updated: false, source: latest.date }
  }

  // 优先 zip 格式（内含 series.sqlite）
  const file = latest.files.find(f => f.format === 'zip') ?? latest.files[0]
  if (!isNonEmptyString(file.file)) throw new Error('manifest 文件名非法')

  const zipPath = dataPath(DUMP_DIR, file.file)
  // 本地已存在且摘要一致的 zip 直接复用（上次运行下载完成后中断的场景）；强制更新时跳过复用
  if (options.force !== true && await verifyFileSha256(zipPath, file.sha256)) {
    log.info('本地 zip 摘要校验通过，跳过下载')
  } else {
    log.info(`正在下载 MangaBaka dump（${file.file}，约 ${Math.round((file.size ?? 0) / 1024 / 1024)}MB）...`)
    await downloadToFile(DATABASE_BASE + file.file, zipPath, {
      timeout: 120000,
      retries: Math.max(policy.retries ?? 2, 4),
      expectedSha256: file.sha256,
    })
  }

  // 解压 series.sqlite（落位为临时名再原子替换）
  const archive = await unzipper.Open.file(zipPath)
  const entry = archive.files.find(f => f.path === SQLITE_NAME)
  if (!entry) throw new Error(`dump 中不存在 '${SQLITE_NAME}'`)

  const finalPath = dataPath(DUMP_DIR, SQLITE_NAME)
  const tempPath = `${finalPath}.tmp`
  await pipeline(entry.stream(), createWriteStream(tempPath))
  // 先关闭旧连接再置空（避免文件句柄泄漏，Windows 上会阻塞替换）
  try { dbConnection?.close() } catch {}
  dbConnection = null
  dbColumns = null
  rmSync(finalPath, { force: true })
  renameSync(tempPath, finalPath)
  rmSync(zipPath, { force: true })

  // 构建归一化标题索引表（落位后再建，索引构建失败则不记录版本，下次更新重试）
  buildTitleIndex(finalPath)

  setDumpInfo('mangabaka', latest.date)
  return { updated: true, source: latest.date }
}