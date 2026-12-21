import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { readJsonArrayElements } from '../src/utils/jsonStream.js'

let dir
test.before(() => { dir = mkdtempSync(join(tmpdir(), 'komga-scraper-json-')) })
test.after(() => { rmSync(dir, { recursive: true, force: true }) })

async function collect (filePath) {
  const items = []
  for await (const item of readJsonArrayElements(filePath)) items.push(item)
  return items
}

test('readJsonArrayElements：JSON-LD @graph 根结构逐个产出元素', async () => {
  const filePath = join(dir, 'graph.json')
  writeFileSync(filePath, JSON.stringify({
    '@context': { schema: 'http://schema.org/' },
    '@graph': [
      { '@id': 'a', 'schema:name': 'A' },
      { '@id': 'b', 'schema:name': 'B' },
      { '@id': 'c', 'schema:name': 'C' },
    ],
  }))
  const items = await collect(filePath)
  assert.deepEqual(items.map(i => i['@id']), ['a', 'b', 'c'])
})

test('readJsonArrayElements：纯顶层数组根结构逐个产出元素', async () => {
  const filePath = join(dir, 'array.json')
  writeFileSync(filePath, JSON.stringify([{ id: 1 }, { id: 2 }, { id: 3 }]))
  const items = await collect(filePath)
  assert.deepEqual(items, [{ id: 1 }, { id: 2 }, { id: 3 }])
})

test('readJsonArrayElements：大文件逐个产出而不整体缓冲', async () => {
  const filePath = join(dir, 'big.json')
  const total = 20000
  const items = Array.from({ length: total }, (_, i) => ({ '@id': String(i), pad: 'x'.repeat(200) }))
  writeFileSync(filePath, JSON.stringify({ '@graph': items }))

  let count = 0
  let last = null
  for await (const item of readJsonArrayElements(filePath)) {
    count += 1
    last = item
  }
  assert.equal(count, total)
  assert.equal(last['@id'], String(total - 1))
})
