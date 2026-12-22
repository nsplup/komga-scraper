import { STATUS, ALL_STATUSES, listByStatus } from '../state/scrapeState.js'
import { createLogger } from '../utils/logger.js'

const log = createLogger('List')

/**
 * 列出刮削队列
 * @param {string[]} statuses 为空时列出全部状态；否则仅列出指定的状态（大小写不敏感）
 * @returns {number} 退出码
 */
export function runList (statuses) {
  const requested = statuses.length > 0
    ? statuses.map(status => status.toUpperCase()).filter(status => ALL_STATUSES.includes(status))
    : ALL_STATUSES

  const invalid = statuses.filter(status => !ALL_STATUSES.includes(status.toUpperCase()))
  if (invalid.length > 0) {
    log.warn(`未知状态: ${invalid.join(', ')}（可选: ${ALL_STATUSES.join('/')}）`)
  }

  for (const status of requested) {
    const rows = listByStatus([status])
    console.log(`\n== ${status}（${rows.length} 本） ==`)
    for (const row of rows) {
      const missing = row.missing_fields && row.missing_fields !== '[]'
        ? `  缺失: ${row.missing_fields}`
        : ''
      const error = row.error ? `  错误: ${row.error}` : ''
      console.log(`  [${row.book_id}] ${row.series_title} / ${row.book_name}${missing}${error}`)
    }
  }
  return 0
}
