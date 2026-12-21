import { openDatabase, dataPath } from './store.js'
import { createLogger } from '../utils/logger.js'

const log = createLogger('Dump')

/**
 * dump 更新编排：记录每个来源的更新时间与版本标识，判断是否过期
 * 更新记录存放在 Data/dumps.db 的 providers 表
 */

function metaDb () {
  const db = openDatabase(dataPath('dumps.db'))
  db.exec(`
    CREATE TABLE IF NOT EXISTS providers (
      name TEXT PRIMARY KEY,
      updated_at TEXT,
      source TEXT
    )
  `)
  return db
}

/**
 * 获取来源的更新记录
 * @param {string} name
 * @returns {{updatedAt: string|null, source: string|null}|null}
 */
export function getDumpInfo (name) {
  const db = metaDb()
  try {
    const row = db.prepare('SELECT updated_at, source FROM providers WHERE name = ?').get(name)
    return row ? { updatedAt: row.updated_at, source: row.source } : null
  } finally {
    db.close()
  }
}

/**
 * 记录来源更新完成
 * @param {string} name
 * @param {string} source 版本标识（日期 / sha256 / release tag 等）
 */
export function setDumpInfo (name, source) {
  const db = metaDb()
  try {
    db.prepare(`
      INSERT INTO providers (name, updated_at, source) VALUES (?, ?, ?)
      ON CONFLICT(name) DO UPDATE SET updated_at = excluded.updated_at, source = excluded.source
    `).run(name, new Date().toISOString(), String(source))
  } finally {
    db.close()
  }
}

/**
 * 判断来源是否需要更新
 * @param {string} name
 * @param {number|null} intervalDays 间隔天数（null/0 表示关闭自动更新）
 * @returns {boolean}
 */
export function isDumpStale (name, intervalDays) {
  if (!intervalDays || intervalDays <= 0) return false
  const info = getDumpInfo(name)
  if (!info || !info.updatedAt) return true
  const age = Date.now() - new Date(info.updatedAt).getTime()
  return age > intervalDays * 24 * 60 * 60 * 1000
}

/**
 * 运行指定来源（或全部声明来源）的更新
 * @param {string[]} names 来源名列表
 * @param {Array<{name: string, update: Function}>} updatableSources
 * @param {object} [options] { force } force=true 时忽略版本比对，从头下载到转换
 * @returns {Promise<Array<{name: string, updated: boolean, source: string}>>}
 */
export async function runUpdates (names, updatableSources, options = {}) {
  const results = []
  for (const name of names) {
    const source = updatableSources.find(s => s.name === name)
    if (!source) {
      log.warn(`来源 '${name}' 不支持 dump 更新`)
      continue
    }
    log.info(`正在更新来源 '${name}'${options.force ? '（强制，从头下载）' : ''} ...`)
    const started = Date.now()
    try {
      const result = await source.update({ force: options.force === true })
      results.push({ name, updated: result.updated, source: result.source })
      if (result.updated) {
        log.info(`来源 '${name}' 已更新至 ${result.source}（耗时 ${Math.floor((Date.now() - started) / 1000)} 秒）`)
      } else {
        log.info(`来源 '${name}' 无需更新（当前 ${result.source}）`)
      }
    } catch (error) {
      log.error(`来源 '${name}' 更新失败: ${error.message}`)
      throw error
    }
  }
  return results
}
