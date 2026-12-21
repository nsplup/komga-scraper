import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import config from '../src/config/index.js'
import {
  STATUS,
  ALL_STATUSES,
  ensureBook,
  setStatus,
  getBookStatus,
  listByStatus,
  getRetryTasks,
  setMeta,
  getMeta,
  getLastScrapingAt,
  setLastScrapingAt,
} from '../src/state/scrapeState.js'

// 状态库指向临时目录（模块单例按首次调用路径打开，因此先改配置再使用）
config.dump.dataDir = mkdtempSync(join(tmpdir(), 'komga-scraper-state-'))

test('状态机：PENDING → COMPLETED / PARTIAL / FAILED（无 RUNNING 中间态）', () => {
  ensureBook('b1', 'series-1', '作品A', 'Vol.1.cbz')
  assert.equal(getBookStatus('b1').status, STATUS.PENDING)
  assert.equal(getBookStatus('b1').series_id, 'series-1')

  setStatus('b1', STATUS.COMPLETED)
  assert.equal(getBookStatus('b1').status, STATUS.COMPLETED)

  ensureBook('b2', 'series-1', '作品A', 'Vol.2.cbz')
  setStatus('b2', STATUS.PARTIAL, { missingFields: ['summary', 'tags'] })
  const b2 = getBookStatus('b2')
  assert.equal(b2.status, STATUS.PARTIAL)
  assert.deepEqual(JSON.parse(b2.missing_fields), ['summary', 'tags'])

  ensureBook('b3', 'series-2', '作品B', 'Vol.1.cbz')
  setStatus('b3', STATUS.FAILED, { error: 'HTTP 500' })
  assert.equal(getBookStatus('b3').status, STATUS.FAILED)
  assert.equal(getBookStatus('b3').error, 'HTTP 500')
})

test('ensureBook：重复登记刷新名称与 seriesId 但保留状态', () => {
  ensureBook('b1', 'series-9', '作品A（改名）', 'Vol.1.cbz')
  const row = getBookStatus('b1')
  assert.equal(row.series_title, '作品A（改名）')
  assert.equal(row.series_id, 'series-9')
  assert.equal(row.status, STATUS.COMPLETED)
})

test('重置回 PENDING：清空缺失与错误信息，队列可再次推入任务', () => {
  setStatus('b2', STATUS.PENDING, { missingFields: null, error: null })
  const row = getBookStatus('b2')
  assert.equal(row.status, STATUS.PENDING)
  assert.equal(row.missing_fields, null)
  assert.equal(row.error, null)
  const pending = getRetryTasks([STATUS.PENDING])
  assert.ok(pending.some(t => t.id === 'b2' && t.seriesId === 'series-1'))

  // 恢复 PARTIAL，不影响后续用例
  setStatus('b2', STATUS.PARTIAL, { missingFields: ['summary', 'tags'] })
})

test('listByStatus / getRetryTasks：按状态筛选', () => {
  const partial = listByStatus([STATUS.PARTIAL])
  assert.equal(partial.length, 1)
  assert.equal(partial[0].book_id, 'b2')

  const failed = getRetryTasks([STATUS.FAILED])
  assert.equal(failed.length, 1)
  assert.equal(failed[0].id, 'b3')
  assert.equal(failed[0].seriesId, 'series-2')
  assert.equal(failed[0].seriesTitle, '作品B')
})

test('meta：lastScrapingAt 读写', () => {
  assert.equal(getLastScrapingAt(), null)
  setLastScrapingAt('2026-12-16T00:00:00.000Z')
  assert.equal(getLastScrapingAt(), new Date('2026-12-16T00:00:00.000Z').getTime())
  assert.equal(getMeta('lastScrapingAt'), '2026-12-16T00:00:00.000Z')
  setMeta('k', 'v')
  assert.equal(getMeta('k'), 'v')
})

test('非法状态抛出异常', () => {
  assert.throws(() => setStatus('b1', 'INVALID'))
  assert.ok(ALL_STATUSES.includes(STATUS.PENDING))
})
