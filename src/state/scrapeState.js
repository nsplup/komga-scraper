import { DatabaseSync } from 'node:sqlite'

import config from '../config/index.js'
import { dataPath } from '../dump/store.js'
import { createLogger } from '../utils/logger.js'

const log = createLogger('State')

/**
 * 刮削状态库（Data/state.db）
 *
 * 状态：
 * - PENDING   待处理（新发现书籍入队 / --reset 重置后回到此状态）
 * - COMPLETED 完成（所有声明字段均获取成功）
 * - PARTIAL   部分完成（存在未能获取的声明元数据字段）
 * - FAILED    失败（写元数据失败或处理异常）
 *
 * 队列规则（由主流程从状态队列推入任务队列）：
 * - PENDING：每次刮削自动处理
 * - FAILED：每次刮削自动重新处理
 * - PARTIAL：仅在 --partial、--force 或「dump 自动更新后自动重试」开启且发生更新时处理
 */

export const STATUS = {
  PENDING: 'PENDING',
  COMPLETED: 'COMPLETED',
  PARTIAL: 'PARTIAL',
  FAILED: 'FAILED',
}

export const ALL_STATUSES = Object.values(STATUS)

let dbConnection = null

function db () {
  if (dbConnection === null) {
    const path = dataPath('state.db')
    dbConnection = new DatabaseSync(path)
    dbConnection.exec(`
      CREATE TABLE IF NOT EXISTS books (
        book_id TEXT PRIMARY KEY,
        series_id TEXT,
        series_title TEXT,
        book_name TEXT,
        status TEXT NOT NULL DEFAULT '${STATUS.PENDING}',
        missing_fields TEXT,
        error TEXT,
        updated_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_books_status ON books (status);
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT
      );
    `)
  }
  return dbConnection
}

/** 登记书籍（携带 seriesId；不存在时插入 PENDING，存在时刷新系列信息） */
export function ensureBook (bookId, seriesId, seriesTitle, bookName) {
  db().prepare(`
    INSERT INTO books (book_id, series_id, series_title, book_name, status, updated_at)
    VALUES (?, ?, ?, ?, '${STATUS.PENDING}', ?)
    ON CONFLICT(book_id) DO UPDATE SET
      series_id = excluded.series_id,
      series_title = excluded.series_title,
      book_name = excluded.book_name
  `).run(bookId, seriesId, seriesTitle, bookName, new Date().toISOString())
}

/** 设置书籍状态（PENDING/COMPLETED/PARTIAL/FAILED） */
export function setStatus (bookId, status, { missingFields = null, error = null } = {}) {
  if (!ALL_STATUSES.includes(status)) {
    throw new Error(`未知的刮削状态: ${status}`)
  }
  db().prepare(`
    UPDATE books
    SET status = ?, missing_fields = ?, error = ?, updated_at = ?
    WHERE book_id = ?
  `).run(
    status,
    missingFields === null ? null : JSON.stringify(missingFields),
    error,
    new Date().toISOString(),
    bookId
  )
}

/** 查询书籍当前状态 */
export function getBookStatus (bookId) {
  return db().prepare('SELECT * FROM books WHERE book_id = ?').get(bookId) ?? null
}

/** 按状态列出队列 */
export function listByStatus (statuses) {
  const placeholders = statuses.map(() => '?').join(', ')
  return db().prepare(`
    SELECT book_id, series_id, series_title, book_name, status, missing_fields, error, updated_at
    FROM books WHERE status IN (${placeholders})
    ORDER BY series_title, book_name
  `).all(...statuses)
}

/** 从状态队列取出任务推入任务队列（携带 seriesId） */
export function getRetryTasks (statuses) {
  return listByStatus(statuses).map(row => ({
    id: row.book_id,
    seriesId: row.series_id,
    seriesTitle: row.series_title,
    name: row.book_name,
  }))
}

/** meta 表读写 */
export function getMeta (key) {
  const row = db().prepare('SELECT value FROM meta WHERE key = ?').get(key)
  return row?.value ?? null
}

export function setMeta (key, value) {
  db().prepare(`
    INSERT INTO meta (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, String(value))
}

export function getLastScrapingAt () {
  const value = getMeta('lastScrapingAt')
  if (!value) return null
  const timestamp = new Date(value).getTime()
  return Number.isNaN(timestamp) ? null : timestamp
}

export function setLastScrapingAt (value) {
  setMeta('lastScrapingAt', value)
}
