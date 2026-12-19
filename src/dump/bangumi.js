import { createReadStream, createWriteStream, renameSync, rmSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import unzipper from 'unzipper'
import { parseToMap } from '@bgm38/wiki'
import { DatabaseSync } from 'node:sqlite'

import config from '../config/index.js'
import { requestJSON, downloadToFile } from '../utils/http.js'
import { normalizeStr } from '../utils/normalizeStr.js'
import isNonEmptyString from '../utils/isNonEmptyString.js'
import { createLogger } from '../utils/logger.js'
import { parseSeriesTitle } from '../parser/volumeParser.js'
import { openDatabase, dataPath, greedyLikePattern } from './store.js'
import { getDumpInfo, setDumpInfo } from './registry.js'
import { AUTHOR_ROLES, parseAuthor, dedupeAuthors, dedupeTags } from '../metadata/authors.js'

const log = createLogger('Bangumi')

const AUX_URL = 'https://raw.githubusercontent.com/bangumi/Archive/refs/heads/master/aux/latest.json'
const DUMP_DIR = 'Bangumi'
const DUMP_FILE = 'subject.jsonlines'

let dbConnection = null

/**
 * Bangumi dump Provider
 *
 * dump：bangumi/Archive（subject.jsonlines.zip，sha256 校验）→ 转换为 SQLite
 * 查表：贪婪化 LIKE 缩小候选 → 归一化精确匹配（name 与 name_cn 双变体）
 */

/** ISBN 字段规整：infobox 值可能为数组或含空格 */
function toIsbnText (value) {
  if (value === null || value === undefined) return null
  const text = Array.isArray(value) ? value.map(v => String(v).trim()).join(', ') : String(value).trim()
  return text === '' ? null : text
}

function db () {
  if (dbConnection === null) {
    const path = dataPath(DUMP_DIR, 'bangumi.db')
    if (!existsSync(path)) {
      log.warn(`Bangumi 数据库不存在: ${path}，请先执行 --update bangumi`)
      return null
    }
    dbConnection = new DatabaseSync(path, { readOnly: true })
  }
  return dbConnection
}

/** 从 infobox 提取作者（角色前缀经扫描器处理） */
function extractAuthors (infoData) {
  const authors = []
  for (const role of ['作者', '作画', '插图', '原作', '脚本']) {
    if (!infoData.has(role)) continue
    const value = infoData.get(role)
    if (!isNonEmptyString(value) && !Array.isArray(value)) continue
    for (const raw of [].concat(value)) {
      const parsed = parseAuthor(raw)
      if (Array.isArray(parsed)) authors.push(...parsed)
    }
  }
  return dedupeAuthors(authors)
}

/**
 * 搜索系列（查表）
 * @param {string} keyword Komga 系列名
 * @returns {{series: null, volumes: Map}|null}
 */
export async function search (keyword) {
  const connection = db()
  if (connection === null) return null

  const pattern = greedyLikePattern(keyword)
  if (pattern === null) return null

  const rows = connection.prepare(`
    SELECT id, name, name_cn, date, summary, authors_json, isbn, tags_json
    FROM subjects
    WHERE norm_name LIKE ? OR norm_series LIKE ? OR norm_name_cn LIKE ?
  `).all(pattern, pattern, pattern)

  const normKeyword = normalizeStr(keyword)
  const volumes = new Map()

  for (const row of rows) {
    // 归一化精确匹配（完整标题 / 系列名部分 / 中文名 任一变体）
    const normSeries = normalizeStr(parseSeriesTitle(row.name ?? '').series)
    if (normalizeStr(row.name) !== normKeyword && normSeries !== normKeyword && normalizeStr(row.name_cn) !== normKeyword) {
      continue
    }

    const parsed = parseSeriesTitle(row.name ?? '')
    const volKey = parsed.volumeNum !== null ? String(parsed.volumeNum) : '0'
    if (volumes.has(volKey)) continue // 同卷重复条目取首个

    let authors = []
    let tags = []
    try { authors = JSON.parse(row.authors_json ?? '[]') } catch {}
    try { tags = JSON.parse(row.tags_json ?? '[]') } catch {}

    volumes.set(volKey, {
      title: row.name,
      number: parsed.volumeNum !== null ? String(parsed.volumeNum) : null,
      authors,
      isbn: row.isbn,
      summary: row.summary ?? '',
      releaseDate: row.date ?? null,
      tags,
      links: [{ label: 'Bangumi', url: `https://bgm.tv/subject/${row.id}` }],
    })
  }

  if (volumes.size === 0) {
    log.debug(`未找到匹配条目: '${keyword}'`)
    return null
  }
  log.debug(`找到 ${volumes.size} 卷: '${keyword}'`)
  return { series: null, volumes }
}

/**
 * 将 subject.jsonlines 转换为 SQLite
 */
export async function convertJsonlines (jsonlinesPath) {
  const dbPath = dataPath(DUMP_DIR, 'bangumi.db')
  const tempPath = `${dbPath}.tmp`
  rmSync(tempPath, { force: true })

  const target = openDatabase(tempPath)
  // 转换期间关闭同步并使用内存回滚日志，大幅加速批量写入
  target.exec('PRAGMA journal_mode = MEMORY; PRAGMA synchronous = OFF;')
  // 仅保留书籍（type=1）并预解析 infobox，减小数据库体积
  target.exec(`
    CREATE TABLE subjects (
      id INTEGER PRIMARY KEY,
      name TEXT,
      norm_name TEXT,
      norm_series TEXT,
      name_cn TEXT,
      norm_name_cn TEXT,
      date TEXT,
      summary TEXT,
      authors_json TEXT,
      isbn TEXT,
      tags_json TEXT
    );
    CREATE INDEX idx_subjects_norm ON subjects (norm_name);
    CREATE INDEX idx_subjects_series ON subjects (norm_series);
    CREATE INDEX idx_subjects_norm_cn ON subjects (norm_name_cn);
  `)

  const insert = target.prepare(`
    INSERT INTO subjects (id, name, norm_name, norm_series, name_cn, norm_name_cn, date, summary, authors_json, isbn, tags_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  const rl = createInterface({ input: createReadStream(jsonlinesPath, { encoding: 'utf8' }), terminal: false })
  let count = 0
  target.exec('BEGIN TRANSACTION;')

  for await (const line of rl) {
    if (line.trim() === '') continue
    let subject
    try {
      subject = JSON.parse(line)
    } catch {
      continue
    }
    // 只保留书籍类条目（type=1），其余直接丢弃
    if (!subject || subject.id === undefined || subject.type !== 1) continue

    // 预解析 infobox：提取作者（含角色前缀处理）与 ISBN
    let infoData = new Map()
    try {
      infoData = parseToMap(subject.infobox ?? '').data
    } catch (error) {
      log.debug(`infobox 解析失败 (${subject.id}): ${error.message}`)
    }

    let tags = []
    try {
      tags = JSON.parse(subject.tags ?? '[]')
        .map(tag => tag?.name)
        .filter(isNonEmptyString)
    } catch {}

    insert.run(
      subject.id,
      subject.name ?? null,
      normalizeStr(subject.name ?? ''),
      normalizeStr(parseSeriesTitle(subject.name ?? '').series),
      subject.name_cn ?? null,
      normalizeStr(subject.name_cn ?? ''),
      subject.date ?? null,
      subject.summary ?? null,
      JSON.stringify(extractAuthors(infoData)),
      toIsbnText(infoData.get('ISBN')),
      JSON.stringify(dedupeTags(tags))
    )
    count += 1
    if (count % 5000 === 0) {
      target.exec('COMMIT; BEGIN TRANSACTION;')
      log.debug(`已转换 ${count} 条 ...`)
    }
  }

  target.exec('COMMIT;')
  target.close()
  rmSync(dbPath, { force: true })
  renameSync(tempPath, dbPath)
  log.info(`Bangumi dump 转换完成，共 ${count} 条`)
}

/** 校验本地已存在的 zip 摘要，匹配返回 true，不匹配/不存在返回 null */
async function verifyExistingZip (zipPath, expectedSha256) {
  try {
    if (!existsSync(zipPath)) return null
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(zipPath)) {
      hash.update(chunk)
    }
    if (hash.digest('hex') !== expectedSha256.replace(/^sha256:/, '')) {
      return null
    }
    return true
  } catch {
    return null
  }
}

/**
 * 更新 dump（供 --update 与自动更新调用）
 * @returns {Promise<{updated: boolean, source: string}>}
 */
export async function update () {
  const { request } = config
  const policy = { timeout: request.timeout, retries: request.retries }

  const aux = await requestJSON(AUX_URL, { headers: { Accept: 'application/json' } }, policy)
  if (!aux || !isNonEmptyString(aux.browser_download_url) || !isNonEmptyString(aux.digest) || !isNonEmptyString(aux.updated_at)) {
    throw new Error('aux latest.json 格式非法')
  }

  const info = getDumpInfo('bangumi')
  if (info && info.source === aux.updated_at) {
    return { updated: false, source: aux.updated_at }
  }

  const workDir = dataPath(DUMP_DIR)
  const zipPath = dataPath(DUMP_DIR, `${DUMP_FILE}.zip`)
  log.info(`正在下载 Bangumi dump（${aux.name}）...`)
  await downloadToFile(aux.browser_download_url, zipPath, {
    timeout: 120000,
    retries: policy.retries,
    expectedSha256: aux.digest,
  })

  // 解压 subject.jsonlines
  rmSync(dataPath(DUMP_DIR, DUMP_FILE), { force: true })
  const archive = await unzipper.Open.file(zipPath)
  const entry = archive.files.find(f => f.path === DUMP_FILE)
  if (!entry) throw new Error(`dump 中不存在 '${DUMP_FILE}'`)
  await pipeline(entry.stream(), createWriteStream(dataPath(DUMP_DIR, DUMP_FILE)))
  rmSync(zipPath, { force: true })

  await convertJsonlines(dataPath(DUMP_DIR, DUMP_FILE))
  rmSync(dataPath(DUMP_DIR, DUMP_FILE), { force: true })

  setDumpInfo('bangumi', aux.updated_at)
  dbConnection = null // 强制重开连接
  return { updated: true, source: aux.updated_at }
}
