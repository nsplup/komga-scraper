import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runUpdates } from '../src/dump/registry.js'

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
