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

test('状态机：PENDING → RUNNING → COMPLETED / PARTIAL / FAILED', () => {
  ensureBook('b1', '作品A', 'Vol.1.cbz')
  assert.equal(getBookStatus('b1').status, STATUS.PENDING)

  setStatus('b1', STATUS.RUNNING)
  assert.equal(getBookStatus('b1').status, STATUS.RUNNING)

  setStatus('b1', STATUS.COMPLETED)
  assert.equal(getBookStatus('b1').status, STATUS.COMPLETED)

  ensureBook('b2', '作品A', 'Vol.2.cbz')
  setStatus('b2', STATUS.PARTIAL, { missingFields: ['summary', 'tags'] })
  const b2 = getBookStatus('b2')
  assert.equal(b2.status, STATUS.PARTIAL)
  assert.deepEqual(JSON.parse(b2.missing_fields), ['summary', 'tags'])

  ensureBook('b3', '作品B', 'Vol.1.cbz')
  setStatus('b3', STATUS.FAILED, { error: 'HTTP 500' })
  assert.equal(getBookStatus('b3').status, STATUS.FAILED)
  assert.equal(getBookStatus('b3').error, 'HTTP 500')
})

test('ensureBook：重复登记刷新名称但保留状态', () => {
  ensureBook('b1', '作品A（改名）', 'Vol.1.cbz')
  const row = getBookStatus('b1')
  assert.equal(row.series_title, '作品A（改名）')
  assert.equal(row.status, STATUS.COMPLETED)
})

test('listByStatus / getRetryTasks：按状态筛选', () => {
  const partial = listByStatus([STATUS.PARTIAL])
  assert.equal(partial.length, 1)
  assert.equal(partial[0].book_id, 'b2')

  const failed = getRetryTasks([STATUS.FAILED])
  assert.equal(failed.length, 1)
  assert.equal(failed[0].id, 'b3')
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
