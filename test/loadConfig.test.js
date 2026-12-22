import { test } from 'node:test'
import assert from 'node:assert/strict'

import { resolveConfig, DEFAULT_PROVIDERS } from '../src/config/loadConfig.js'

test('resolveConfig：配置为空时使用默认 providers', () => {
  const config = resolveConfig({})
  assert.deepEqual(config.providers, DEFAULT_PROVIDERS)
  // 应为副本，修改配置不会污染默认值
  assert.notEqual(config.providers, DEFAULT_PROVIDERS)
})

test('resolveConfig：providers 字段缺失时使用默认 providers', () => {
  const config = resolveConfig({ baseURL: 'http://127.0.0.1:25600' })
  assert.deepEqual(config.providers, DEFAULT_PROVIDERS)
})

test('resolveConfig：声明 providers 时完全按用户配置，未声明的来源不启用', () => {
  const config = resolveConfig({ providers: { madb: ['title'] } })
  assert.deepEqual(config.providers, { madb: ['title'] })
})

test('resolveConfig：声明 providers 为空对象时不启用任何来源', () => {
  const config = resolveConfig({ providers: {} })
  assert.deepEqual(config.providers, {})
})

test('resolveConfig：其他字段使用默认值', () => {
  const config = resolveConfig({ providers: { manual: ['title'] } })
  assert.equal(config.baseURL, 'http://127.0.0.1:25600')
  assert.equal(config.logLevel, 'info')
  assert.equal(config.dump.updateIntervalDays, 7)
  assert.deepEqual(config.bookNameTemplates, [])
})

test('resolveConfig：非法字段名校验失败', () => {
  assert.throws(() => resolveConfig({ providers: { manual: ['number'] } }), /配置文件校验失败/)
})
