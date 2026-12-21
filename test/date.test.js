import { test } from 'node:test'
import assert from 'node:assert/strict'

import { normalizeReleaseDate } from '../src/utils/date.js'

test('normalizeReleaseDate：支持的输入格式统一为 YYYY-MM-DD', () => {
  assert.equal(normalizeReleaseDate('2011-11-28'), '2011-11-28')
  assert.equal(normalizeReleaseDate('2011/11/28'), '2011-11-28')
  assert.equal(normalizeReleaseDate('2011年11月28日'), '2011-11-28')
  assert.equal(normalizeReleaseDate('2011.11.28'), '2011-11-28')
  assert.equal(normalizeReleaseDate('2011-11'), '2011-11-01')
  assert.equal(normalizeReleaseDate('2011年11月'), '2011-11-01')
  assert.equal(normalizeReleaseDate('2011-1-5'), '2011-01-05')
})

test('normalizeReleaseDate：年份不完整或无法解析时返回 null', () => {
  assert.equal(normalizeReleaseDate('2011'), null)
  assert.equal(normalizeReleaseDate('平成23年'), null)
  assert.equal(normalizeReleaseDate(''), null)
  assert.equal(normalizeReleaseDate('   '), null)
  assert.equal(normalizeReleaseDate(null), null)
  assert.equal(normalizeReleaseDate(undefined), null)
  // 月/日越界无法构造合法日期
  assert.equal(normalizeReleaseDate('2011-13-01'), null)
  assert.equal(normalizeReleaseDate('2011-02-30'), null)
})
