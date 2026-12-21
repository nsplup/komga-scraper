import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import config from '../src/config/index.js'
import { openDatabase, dataPath } from '../src/dump/store.js'
import { runUpdates, getDumpInfo, setDumpInfo, isDumpStale } from '../src/dump/registry.js'

// 更新记录库指向临时目录
before(() => {
  config.dump.dataDir = mkdtempSync(join(tmpdir(), 'komga-scraper-registry-'))
})

test('dump 更新记录：写入 / 读取 / 覆盖', () => {
  assert.equal(getDumpInfo('madb'), null)
  setDumpInfo('madb', 'v2026.01')
  const info = getDumpInfo('madb')
  assert.equal(info.source, 'v2026.01')
  assert.equal(Number.isNaN(new Date(info.updatedAt).getTime()), false)
  setDumpInfo('madb', 'v2026.02')
  assert.equal(getDumpInfo('madb').source, 'v2026.02')
})

test('isDumpStale：间隔为 0/空关闭自动更新；无记录视为过期；按更新时间判定', () => {
  setDumpInfo('a', 'v1')
  assert.equal(isDumpStale('a', 0), false)
  assert.equal(isDumpStale('a', null), false)
  assert.equal(isDumpStale('never-updated', 7), true)

  // 刚更新：7 天内不过期
  assert.equal(isDumpStale('a', 7), false)
  // 把更新时间改到 10 天前：超过 7 天即过期
  const db = openDatabase(dataPath('dumps.db'))
  db.prepare("UPDATE providers SET updated_at = ? WHERE name = 'a'")
    .run(new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString())
  db.close()
  assert.equal(isDumpStale('a', 7), true)
  assert.equal(isDumpStale('a', 30), false)
})

test('runUpdates：force 透传给 provider 并返回更新结果', async () => {
  const seen = []
  const sources = [
    { name: 'a', update: async options => { seen.push(options); return { updated: true, source: 'v2' } } },
    { name: 'b', update: async options => { seen.push(options); return { updated: false, source: 'v1' } } },
  ]
  const results = await runUpdates(['a', 'b'], sources, { force: true })
  assert.deepEqual(seen, [{ force: true }, { force: true }])
  assert.deepEqual(results, [
    { name: 'a', updated: true, source: 'v2' },
    { name: 'b', updated: false, source: 'v1' },
  ])
})

test('runUpdates：未声明来源告警并跳过', async () => {
  const results = await runUpdates(['ghost'], [{ name: 'a', update: async () => ({ updated: false, source: 'x' }) }])
  assert.equal(results.length, 0)
})
