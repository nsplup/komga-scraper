import { createWriteStream, renameSync, rmSync, existsSync } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { DatabaseSync } from 'node:sqlite'
import unzipper from 'unzipper'

import config from '../config/index.js'
import { requestJSON, downloadToFile, DEFAULT_USER_AGENT } from '../utils/http.js'
import { normalizeStr } from '../utils/normalizeStr.js'
import isNonEmptyString from '../utils/isNonEmptyString.js'
import { createLogger } from '../utils/logger.js'
import { readJsonArrayElements } from '../utils/jsonStream.js'
import { parseSeriesTitle, toValidVolume } from '../parser/volumeParser.js'
import { openDatabase, dataPath, extractNameCandidates, matchEntities, greedyLikePattern } from './store.js'
import { getDumpInfo, setDumpInfo } from './registry.js'
import { parseAuthor, dedupeAuthors } from '../metadata/authors.js'

const log = createLogger('MADB')

const RELEASES_API = 'https://api.github.com/repos/mediaarts-db/dataset/releases/latest'
/** 主分支 data/ 路径兜底（Releases 资产缺失时使用） */
const FALLBACK_BASE = 'https://raw.githubusercontent.com/mediaarts-db/dataset/main/data/json-ld'

/** 需要的数据集：cm101 マンガ単行本（item）、cm104 マンガ単行本シリーズ（collection） */
const DATASETS = [
  {
    id: 'cm101',
    // Releases 资产名与主分支 data/ 文件名不同，按候选模式匹配
    patterns: ['metadata_cm-item_cm101_json.zip', 'metadata101_json.zip'],
  },
  {
    id: 'cm104',
    patterns: ['metadata_cm-col_cm104_json.zip', 'metadata104_json.zip'],
  },
]

const DUMP_DIR = 'MADB'
let dbConnection = null

/**
 * MADB dump Provider
 *
 * dump：mediaarts-db/dataset Releases（JSON-LD zip）→ 流式解析 @graph 转换为 SQLite
 * 查表：贪婪化 LIKE 缩小候选 → 归一化精确匹配（名称变体表）
 */

function db () {
  if (dbConnection === null) {
    const path = dataPath(DUMP_DIR, 'madb.db')
    if (!existsSync(path)) {
      log.warn(`MADB 数据库不存在: ${path}，请先执行 --update madb`)
      return null
    }
    dbConnection = new DatabaseSync(path, { readOnly: true })
  }
  return dbConnection
}

/** 读取对象中首个非空字段（兼容带/不带 schema: 前缀） */
export function getField (item, names) {
  for (const name of names) {
    const value = item[name]
    if (value !== undefined && value !== null) return value
  }
  return null
}

export function collectCreators (raw) {
  const creators = []
  const values = Array.isArray(raw) ? raw : (raw !== null && raw !== undefined ? [raw] : [])
  for (const value of values) {
    if (typeof value === 'string' && isNonEmptyString(value)) {
      creators.push(...parseAuthor(value))
    }
  }
  return dedupeAuthors(creators)
}

/** 将 JSON-LD 字段值净化为可绑定的文本（string/number/array → string|null） */
export function toText (value) {
  if (value === null || value === undefined) return null
  if (typeof value === 'string') return value.trim() === '' ? null : value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) {
    // 数组：优先取首个纯字符串元素，否则取首个语言标签值
    const candidates = extractNameCandidates(value)
    return candidates.length > 0 ? candidates[0] : JSON.stringify(value)
  }
  if (typeof value === 'object') return JSON.stringify(value)
  return null
}

function parseDate (value) {
  if (!isNonEmptyString(value)) return null
  const m = /^(\d{4})-?(\d{2})?-?(\d{2})?$/.exec(String(value).trim())
  if (!m) return null
  const [, y, mo, d] = m
  // 月缺失或为 00（如 "20050400"）无法构造合法 LocalDate，返回 null
  if (!mo || mo === '00') return null
  // 日为 00 时视为月中未知，取 01
  return `${y}-${mo}-${d && d !== '00' ? d : '01'}`
}

/** 创建转换目标库（books / series / variants 三表） */
export function createTargetDb (tempPath) {
  const target = openDatabase(tempPath)
  // 转换期间关闭同步并使用内存回滚日志，大幅加速批量写入
  target.exec('PRAGMA journal_mode = MEMORY; PRAGMA synchronous = OFF;')
  target.exec(`
    CREATE TABLE books (
      id TEXT PRIMARY KEY,
      name TEXT,
      label TEXT,
      volume_number TEXT,
      isbn TEXT,
      date_published TEXT,
      creators_json TEXT,
      description TEXT
    );
    CREATE TABLE series (
      id TEXT PRIMARY KEY,
      name TEXT,
      creators_json TEXT,
      date_published TEXT,
      number_of_items TEXT,
      description TEXT
    );
    CREATE TABLE variants (
      entity_id TEXT,
      kind TEXT,
      norm TEXT
    );
    CREATE INDEX idx_variants_norm ON variants (norm, kind);
    -- 同一实体的同一变体只保留一条（名称与别名归一化后可能相同）
    CREATE UNIQUE INDEX idx_variants_unique ON variants (entity_id, kind, norm);
  `)

  const insertBook = target.prepare(`
    INSERT INTO books (id, name, label, volume_number, isbn, date_published, creators_json, description)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertSeries = target.prepare(`
    INSERT INTO series (id, name, creators_json, date_published, number_of_items, description)
    VALUES (?, ?, ?, ?, ?, ?)
  `)
  const insertVariant = target.prepare('INSERT OR IGNORE INTO variants (entity_id, kind, norm) VALUES (?, ?, ?)')

  const addVariants = (id, kind, candidates) => {
    for (const candidate of candidates) {
      const norm = normalizeStr(candidate)
      if (norm !== '') insertVariant.run(id, kind, norm)
    }
  }

  target.exec('BEGIN TRANSACTION;')
  let pending = 0

  /** 处理单个 JSON-LD 条目 */
  const handleItem = (datasetId, item) => {
    const id = item['@id'] ?? item.identifier
    if (!id) return
    pending += 1
    if (pending >= 5000) {
      target.exec('COMMIT; BEGIN TRANSACTION;')
      pending = 0
    }

    if (datasetId === 'cm101') {
      const nameCandidates = extractNameCandidates(getField(item, ['schema:name', 'name']))
      const labelCandidates = extractNameCandidates(getField(item, ['rdfs:label', 'label']))
      const name = nameCandidates[0] ?? labelCandidates[0] ?? null
      const label = labelCandidates[0] ?? name

      insertBook.run(
        id,
        toText(name),
        toText(label),
        toText(getField(item, ['schema:volumeNumber', 'volumeNumber'])),
        toText(getField(item, ['schema:isbn', 'isbn'])),
        toText(getField(item, ['schema:datePublished', 'datePublished'])),
        JSON.stringify(collectCreators(getField(item, ['schema:creator', 'creator']))),
        toText(getField(item, ['schema:description', 'description']))
      )
      addVariants(id, 'book', [
        ...nameCandidates,
        ...labelCandidates,
        ...extractNameCandidates(getField(item, ['schema:alternativeHeadline', 'alternativeHeadline'])),
      ])
    } else if (datasetId === 'cm104') {
      const nameCandidates = extractNameCandidates(getField(item, ['schema:name', 'name']))
      const name = nameCandidates[0] ?? null

      insertSeries.run(
        id,
        toText(name),
        JSON.stringify(collectCreators(getField(item, ['schema:creator', 'creator']))),
        toText(getField(item, ['schema:datePublished', 'datePublished'])),
        toText(getField(item, ['schema:numberOfItems', 'numberOfItems'])),
        toText(getField(item, ['schema:description', 'description']))
      )
      addVariants(id, 'series', [
        ...nameCandidates,
        ...extractNameCandidates(getField(item, ['schema:alternateName', 'alternateName'])),
        ...extractNameCandidates(getField(item, ['ma:seriesName', 'seriesName'])),
      ])
    }
  }

  return {
    target,
    handleItem,
    /** 提交剩余事务 */
    commit () {
      target.exec('COMMIT;')
    },
  }
}

function bookEntry (row) {
  const parsed = parseSeriesTitle(row.label || row.name || '')
  const explicitVol = toValidVolume(row.volume_number ?? '')
  const volNum = explicitVol ?? parsed.volumeNum
  const volKey = volNum !== null ? String(volNum) : '0'

  let creators = []
  try { creators = JSON.parse(row.creators_json ?? '[]') } catch {}

  return [volKey, {
    title: row.label || row.name,
    number: volNum !== null ? String(volNum) : null,
    authors: creators,
    isbn: row.isbn,
    releaseDate: parseDate(row.date_published),
    links: [{ label: 'MADB', url: row.id }],
  }]
}

/**
 * 搜索系列（查表）
 */
export async function search (keyword) {
  const connection = db()
  if (connection === null) return null

  if (greedyLikePattern(keyword) === null) return null

  const volumes = new Map()
  let seriesMeta = null

  // 单行本（逐卷）
  for (const id of matchEntities(connection, { table: 'variants', kindColumn: 'kind', kindValue: 'book', keyword })) {
    const row = connection.prepare('SELECT * FROM books WHERE id = ?').get(id)
    if (!row) continue
    const [volKey, entry] = bookEntry(row)
    if (!volumes.has(volKey)) volumes.set(volKey, entry)
  }

  // 系列（作品级）
  for (const id of matchEntities(connection, { table: 'variants', kindColumn: 'kind', kindValue: 'series', keyword })) {
    const row = connection.prepare('SELECT * FROM series WHERE id = ?').get(id)
    if (!row) continue
    let creators = []
    try { creators = JSON.parse(row.creators_json ?? '[]') } catch {}
    seriesMeta = {
      title: row.name,
      authors: creators,
      releaseDate: parseDate(row.date_published),
      links: [{ label: 'MADB', url: row.id }],
    }
    break
  }

  if (volumes.size === 0 && seriesMeta === null) {
    log.debug(`未找到匹配条目: '${keyword}'`)
    return null
  }
  log.debug(`命中: '${keyword}'（${volumes.size} 卷）`)
  return { series: seriesMeta, volumes }
}

/**
 * 更新 dump（供 --update 与自动更新调用）
 */
export async function update (options = {}) {
  const { request } = config
  const policy = { timeout: request.timeout, retries: request.retries }

  // 1. 确定版本与下载地址：优先 Release 资产，兜底主分支 data/ 路径
  let source = null
  const downloadTargets = []

  try {
    const release = await requestJSON(RELEASES_API, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': DEFAULT_USER_AGENT },
    }, policy)
    if (release && isNonEmptyString(release.tag_name) && Array.isArray(release.assets)) {
      for (const dataset of DATASETS) {
        // 依候选模式匹配 Release 资产，未命中时回退主分支路径
        const asset = release.assets.find(a => dataset.patterns.includes(a.name))
        downloadTargets.push({
          url: asset ? asset.browser_download_url : `${FALLBACK_BASE}/${dataset.patterns[0]}`,
          name: asset?.name ?? dataset.patterns[0],
          dataset,
        })
      }
      source = release.tag_name
    }
  } catch (error) {
    log.warn(`获取 Releases 信息失败，回退主分支数据: ${error.message}`)
  }

  if (source === null) {
    for (const dataset of DATASETS) {
      downloadTargets.push({ url: `${FALLBACK_BASE}/${dataset.patterns[0]}`, name: dataset.patterns[0], dataset })
    }
    source = 'main'
  }

  const info = options.force === true ? null : getDumpInfo('madb')
  if (info && info.source === source) {
    return { updated: false, source }
  }

  // 2. 建库并流式转换（避免超大 JSON 文件超出字符串上限）
  const dbPath = dataPath(DUMP_DIR, 'madb.db')
  const tempPath = `${dbPath}.tmp`
  rmSync(tempPath, { force: true })
  const { target, handleItem, commit: commitTarget } = createTargetDb(tempPath)

  try {
    for (const download of downloadTargets) {
      const zipPath = dataPath(DUMP_DIR, download.name)
      log.info(`正在下载 ${download.name} ...`)
      await downloadToFile(download.url, zipPath, {
        timeout: 120000,
        retries: Math.max(policy.retries ?? 2, 4),
      })

      const archive = await unzipper.Open.file(zipPath)
      for (const entry of archive.files) {
        if (!entry.path.endsWith('.json')) continue
        const jsonPath = dataPath(DUMP_DIR, entry.path)
        await pipeline(entry.stream(), createWriteStream(jsonPath))

        log.info(`正在转换 ${entry.path} ...`)
        let count = 0
        for await (const item of readJsonArrayElements(jsonPath)) {
          handleItem(download.dataset.id, item)
          count += 1
          if (count % 50000 === 0) log.debug(`  已转换 ${count} 条 ...`)
        }
        log.info(`  ${entry.path} 完成，共 ${count} 条`)
        rmSync(jsonPath, { force: true })
      }
      rmSync(zipPath, { force: true })
    }
  } catch (error) {
    try { target.exec('ROLLBACK;') } catch {}
    target.close()
    rmSync(tempPath, { force: true })
    throw error
  }

  commitTarget()
  target.close()
  rmSync(dbPath, { force: true })
  renameSync(tempPath, dbPath)
  log.info('MADB dump 转换完成')

  setDumpInfo('madb', source)
  // 先关闭旧连接再置空（避免文件句柄泄漏，Windows 上会阻塞替换）
  try { dbConnection?.close() } catch {}
  dbConnection = null
  return { updated: true, source }
}
