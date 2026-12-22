import { getAllBooksSince, EARLIEST_DATE } from '../komga/books.js'
import { resetBookMetadata } from '../komga/metadata.js'
import { resetSeriesMetadata } from '../komga/series.js'
import { normalizeStr } from '../utils/normalizeStr.js'
import { createLogger } from '../utils/logger.js'
import {
  STATUS,
  ensureBook,
  setStatus,
  setLastScrapingAt,
} from '../state/scrapeState.js'

const log = createLogger('Reset')

/**
 * 重置书籍元数据：Komga 各字段清空解锁，书籍回到 PENDING 队列
 * @param {string[]} seriesNames 为空时重置全部书籍；否则按归一化精确匹配重置指定系列
 * @returns {Promise<number>} 退出码（任一书籍重置失败则 1）
 */
export async function runReset (seriesNames) {
  const books = await getAllBooksSince(EARLIEST_DATE)
  const targets = seriesNames.length > 0
    ? books.filter(book => seriesNames.some(name => normalizeStr(name) === normalizeStr(book.seriesTitle)))
    : books

  if (seriesNames.length > 0 && targets.length === 0) {
    log.warn(`未匹配到任何系列: ${seriesNames.join(', ')}（请检查名称，归一化精确匹配）`)
  }

  log.info(`重置 ${targets.length} 本书籍元数据${seriesNames.length > 0 ? `（系列: ${seriesNames.join(', ')}）` : '（全部）'}`)

  // 系列级状态重置（每系列一次）
  const seriesReset = new Set()
  let resetOk = 0
  let resetFailed = 0

  for (const book of targets) {
    const response = await resetBookMetadata(book.id)
    if (response.success !== true) {
      resetFailed += 1
      log.warn(`重置元数据失败: '${book.seriesTitle}/${book.name}': ${response.error}`)
      continue
    }

    if (book.seriesId && !seriesReset.has(book.seriesId)) {
      seriesReset.add(book.seriesId)
      await resetSeriesMetadata(book.seriesId)
    }

    // 队列数据同步：回到 PENDING 队列（携带 seriesId，下次刮削自动重刮）
    ensureBook(book.id, book.seriesId ?? null, book.seriesTitle, book.name)
    setStatus(book.id, STATUS.PENDING, { missingFields: null, error: null })
    resetOk += 1
  }

  // 全量重置：增量时间归零，下次刮削自动全量重刮（指定系列重置不动增量时间）
  if (seriesNames.length === 0) {
    setLastScrapingAt(new Date(0).toISOString())
    log.info('增量时间已归零')
  }

  log.info(`重置完成：成功 ${resetOk}，失败 ${resetFailed}`)
  return resetFailed > 0 ? 1 : 0
}
