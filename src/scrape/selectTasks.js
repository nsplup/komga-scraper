import config from '../config/index.js'
import { getAllBooksSince, EARLIEST_DATE } from '../komga/books.js'
import { STATUS, getRetryTasks, getLastScrapingAt } from '../state/scrapeState.js'
import { normalizeStr } from '../utils/normalizeStr.js'
import { createLogger } from '../utils/logger.js'

const log = createLogger('Scrape')

/**
 * 选取本次刮削任务
 *
 * 1. force 为空数组（--force 不带参数）：全部书籍
 * 2. force 指定系列：仅指定系列（归一化精确匹配），不触碰增量与其他队列
 * 3. 常规：增量书籍 + PENDING 队列 + FAILED 队列 + PARTIAL 队列（partial 为 true 时）
 *
 * @param {object} [options]
 * @param {string[]|null} [options.force] --force 的系列参数；null 表示未指定
 * @param {boolean} [options.partial] 是否处理 PARTIAL 队列
 * @param {boolean} [options.dumpsUpdated] 本次 dump 是否发生自动更新
 * @returns {Promise<Array<{id: string, seriesId: string|null, seriesTitle: string, name: string}>>}
 */
export async function selectTasks ({ force = null, partial = false, dumpsUpdated = false } = {}) {
  const tasks = []

  if (force !== null && force.length === 0) {
    tasks.push(...(await getAllBooksSince(EARLIEST_DATE)))
    log.info('--force：重新刮削全部书籍')
  } else if (force !== null && force.length > 0) {
    // --force 指定系列：只重刮指定系列的全量书籍，不带出增量、FAILED、重置队列、PARTIAL
    const normSeries = force.map(series => normalizeStr(series))
    const allBooks = await getAllBooksSince(EARLIEST_DATE)
    tasks.push(...allBooks.filter(book => normSeries.includes(normalizeStr(book.seriesTitle))))
    log.info(`--force：重新刮削指定系列 ${force.length} 个（命中 ${tasks.length} 本）`)
  } else {
    // 常规：增量 + PENDING + FAILED 自动重试 + （--partial 时）PARTIAL
    const sinceDate = getLastScrapingAt() ?? EARLIEST_DATE
    tasks.push(...(await getAllBooksSince(sinceDate)))

    const pending = getRetryTasks([STATUS.PENDING])
    if (pending.length > 0) {
      log.info(`PENDING 队列待处理: ${pending.length} 本`)
      tasks.push(...pending)
    }

    tasks.push(...getRetryTasks([STATUS.FAILED]))

    // PARTIAL 队列：--partial 时；或 dump 自动更新后按配置自动重试
    if (partial || (config.dump.autoRetryPartialAfterUpdate === true && dumpsUpdated)) {
      if (!partial && dumpsUpdated) {
        log.info('dump 已自动更新，自动重试 PARTIAL 队列')
      }
      tasks.push(...getRetryTasks([STATUS.PARTIAL]))
    }
  }

  // 归一化任务（保留 Komga 书籍对象的 seriesId，用于系列状态写回）
  // 去重（同一书籍可能同时来自增量与重试队列）
  const seen = new Set()
  return tasks
    .map(task => ({
      id: task.id,
      seriesId: task.seriesId ?? null,
      seriesTitle: task.seriesTitle,
      name: task.name,
    }))
    .filter(task => {
      if (seen.has(task.id)) return false
      seen.add(task.id)
      return true
    })
}
