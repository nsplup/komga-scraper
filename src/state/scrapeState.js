import { DatabaseSync } from 'node:sqlite'

import config from '../config/index.js'
import { dataPath } from '../dump/store.js'
import { createLogger } from '../utils/logger.js'

const log = createLogger('State')

/**
 * 刮削状态库（Data/state.db）
 *
 * 状态：
 * - PENDING   待处理（新发现书籍的初始状态）
 * - RUNNING   刮削中
 * - COMPLETED 完成（所有声明字段均获取成功）
 * - PARTIAL   部分完成（存在未能获取的声明元数据字段）
 * - FAILED    失败（写元数据失败或处理异常）
 *
 * 队列规则：
 * - FAILED：每次刮削自动重新处理
 * - PARTIAL：仅在 --partial 或 --force 时重新处理
 */

export const STATUS = {
  PENDING: 'PENDING',
  RUNNING: 'RUNNING',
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
      CREATE TABLE IF NOT EXISTS reset_queue (
        book_id TEXT PRIMARY KEY,
        series_title TEXT,
        book_name TEXT
      );
    `)
  }
  return dbConnection
}

/** 登记书籍（不存在时插入 PENDING，存在时刷新系列名/书籍名） */
export function ensureBook (bookId, seriesTitle, bookName) {
  db().prepare(`
    INSERT INTO books (book_id, series_title, book_name, status, updated_at)
    VALUES (?, ?, ?, '${STATUS.PENDING}', ?)
    ON CONFLICT(book_id) DO UPDATE SET
      series_title = excluded.series_title,
      book_name = excluded.book_name
  `).run(bookId, seriesTitle, bookName, new Date().toISOString())
}

/** 设置书籍状态（RUNNING/COMPLETED/PARTIAL/FAILED） */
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
    SELECT book_id, series_title, book_name, status, missing_fields, error, updated_at
    FROM books WHERE status IN (${placeholders})
    ORDER BY series_title, book_name
  `).all(...statuses)
}

/** 从状态库中取出需要重新处理的任务（不含 Komga 增量） */
export function getRetryTasks (statuses) {
  const rows = listByStatus(statuses)
  return rows.map(row => ({
    id: row.book_id,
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

/**
 * 重置队列：被 --reset 指定系列重置的书籍登记在此，
 * 下次刮削自动重新处理（处理时移除）
 */
export function enqueueReset (bookId, seriesTitle, bookName) {
  db().prepare(`
    INSERT INTO reset_queue (book_id, series_title, book_name) VALUES (?, ?, ?)
    ON CONFLICT(book_id) DO UPDATE SET series_title = excluded.series_title, book_name = excluded.book_name
  `).run(bookId, seriesTitle, bookName)
}

/** 取出全部待重刮任务（不清除，处理成功后 removeReset 单独移除） */
export function getResetQueue () {
  return db().prepare('SELECT book_id, series_title, book_name FROM reset_queue').all()
    .map(row => ({ id: row.book_id, seriesTitle: row.series_title, name: row.book_name }))
}

export function removeReset (bookId) {
  db().prepare('DELETE FROM reset_queue WHERE book_id = ?').run(bookId)
}

/** 删除书籍状态行（--reset 后清除队列数据） */
export function deleteBook (bookId) {
  db().prepare('DELETE FROM books WHERE book_id = ?').run(bookId)
}

/** 清空全部书籍状态行 */
export function clearBooks () {
  db().prepare('DELETE FROM books').run()
}
