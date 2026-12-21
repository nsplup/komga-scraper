import { test } from 'node:test'
import assert from 'node:assert/strict'

import config from '../src/config/index.js'
import { composeSeries, pickVolumeFields, pickSeriesFields, resolveProviderChain, resolveUpdatable } from '../src/providers/index.js'

const ctx = { request: config.request }

function seriesResult (series, volumes, extra = {}) {
  return { series: series ?? null, volumes: volumes ?? new Map(), ...extra }
}

function captureWarn () {
  // 用户版将「字段无人提供」降为 log.info，同时捕获 warn 与 info
  const originals = [console.warn, console.log]
  const messages = []
  console.warn = (...args) => messages.push(args.join(' '))
  console.log = (...args) => messages.push(args.join(' '))
  return function restore () {
    console.warn = originals[0]
    console.log = originals[1]
    return messages
  }
}

test('回退链：统计所有声明字段，逐字段向首个实际提供者索要', async () => {
  const restore = captureWarn()
  try {
    config.providers = {
      a: ['title', 'summary'],
      b: ['summary', 'tags'],
    }
    const registry = {
      a: { search: async () => seriesResult(null, new Map([['1', { title: 'T1' }]])) },
      b: { search: async () => seriesResult({ summary: 'S', tags: ['x'] }) },
    }

    const composed = await composeSeries('X', ctx, registry)
    assert.notEqual(composed, null)
    assert.deepEqual(composed.neededFields.sort(), ['summary', 'tags', 'title'])

    // 卷 1：title 来自 a（首个提供者），summary/tags 来自 b（a 未提供）
    const vol1 = pickVolumeFields(composed, '1')
    assert.equal(vol1.fields.title, 'T1')
    assert.equal(vol1.fields.summary, 'S')
    assert.deepEqual(vol1.fields.tags, ['x'])
    assert.deepEqual(vol1.missingFields, [])

    // 卷 2：a 无卷 2 条目 → title 缺失并告警；summary/tags 由 b 系列级提供
    const vol2 = pickVolumeFields(composed, '2')
    assert.equal(vol2.fields.title, undefined)
    assert.equal(vol2.fields.summary, 'S')
    assert.deepEqual(vol2.fields.tags, ['x'])
    assert.deepEqual(vol2.missingFields, ['title'])

    const messages = restore()
    assert.ok(messages.some(m => m.includes("'title'") && m.includes('卷 2')), '应输出 title 缺失警告')
    assert.ok(!messages.some(m => m.includes("'summary'") && m.includes('卷 2')), 'summary 不应告警')
  } finally {
    restore()
  }
})

test('回退链：在提供字段的来源处停下，不再向下游索要', async () => {
  const restore = captureWarn()
  try {
    config.providers = {
      a: ['title'],
      b: ['title'],
    }
    let bCalled = false
    const registry = {
      a: { search: async () => seriesResult(null, new Map([['1', { title: 'from-a' }]])) },
      b: { search: async () => { bCalled = true; return seriesResult({ title: 'from-b' }) } },
    }

    const composed = await composeSeries('X', ctx, registry)
    // a 已实际提供 title → b 不再被查询
    assert.equal(bCalled, false)
    assert.equal(pickVolumeFields(composed, '1').fields.title, 'from-a')
  } finally {
    restore()
  }
})

test('回退链：某来源查询异常时向下一个声明该字段的来源索要', async () => {
  const restore = captureWarn()
  try {
    config.providers = {
      a: ['summary'],
      b: ['summary'],
    }
    const registry = {
      a: { search: async () => { throw new Error('boom') } },
      b: { search: async () => seriesResult({ summary: 'fallback' }) },
    }

    const composed = await composeSeries('X', ctx, registry)
    assert.equal(pickVolumeFields(composed, '1').fields.summary, 'fallback')
  } finally {
    restore()
  }
})

test('回退链：字段走完仍为空时告警，且同一卷同一字段仅告警一次', async () => {
  const restore = captureWarn()
  try {
    config.providers = {
      a: ['tags'],
    }
    const registry = {
      a: { search: async () => seriesResult(null, new Map([['1', { tags: [] }]])) },
    }

    const composed = await composeSeries('X', ctx, registry)
    pickVolumeFields(composed, '1')
    pickVolumeFields(composed, '1') // 第二次命中缓存，不应重复告警
    const messages = restore()
    const warnings = messages.filter(m => m.includes("'tags'"))
    assert.equal(warnings.length, 1)
  } finally {
    restore()
  }
})

test('回退链：所有来源未命中时返回 null', async () => {
  config.providers = { a: ['title'] }
  const registry = {
    a: { search: async () => null },
  }
  const composed = await composeSeries('X', ctx, registry)
  assert.equal(composed, null)
  assert.equal(pickVolumeFields(composed, '1'), null)
  assert.equal(pickSeriesFields(composed), null)
})

test('回退链：系列级字段（status）沿回退链取首个非空值', async () => {
  config.providers = {
    manual: ['status', 'title'],
    mangabaka: ['status'],
  }
  const registry = {
    manual: { search: async () => seriesResult({ title: 'T', status: undefined }) },
    mangabaka: { search: async () => seriesResult({ status: 'ONGOING' }) },
  }
  const composed = await composeSeries('X', ctx, registry)
  const series = pickSeriesFields(composed)
  assert.equal(series.fields.status, 'ONGOING')
  assert.equal(series.fields.title, 'T')
  // status 未声明时任何来源都不得提供 → 记入系列级缺失清单，但不影响书籍 PARTIAL
  assert.deepEqual(series.missingFields, [])
})

test('回退链：声明了却无人提供的系列级字段进入系列缺失清单，不计入书籍缺失', async () => {
  config.providers = { manual: ['status', 'summary'] }
  const registry = {
    manual: { search: async () => seriesResult({ summary: 'S' }) },
  }
  const composed = await composeSeries('X', ctx, registry)
  assert.deepEqual(pickSeriesFields(composed).missingFields, ['status'])
  assert.deepEqual(pickVolumeFields(composed, '1').missingFields, [])
})

test('resolveProviderChain：未知来源与未知字段被过滤并保持声明顺序', () => {
  config.providers = {
    ghost: ['title'],
    mangabaka: ['tags', 'bogus', 'status', 'number'],
    manual: ['title'],
  }
  const chain = resolveProviderChain()
  assert.deepEqual(chain.map(p => p.name), ['mangabaka', 'manual'])
  assert.deepEqual(chain[0].fields, ['tags', 'status'])
  assert.deepEqual(chain[1].fields, ['title'])
})

test('resolveUpdatable：仅包含支持更新的来源（manual 不支持）', () => {
  config.providers = { manual: ['title'], bangumi: ['summary'], madb: ['title'], mangabaka: ['tags'] }
  const names = resolveUpdatable().map(p => p.name)
  assert.deepEqual(names, ['bangumi', 'madb', 'mangabaka'])
})
