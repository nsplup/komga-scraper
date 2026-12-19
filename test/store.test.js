import { test } from 'node:test'
import assert from 'node:assert/strict'

import { greedyLikePattern, extractNameCandidates, matchEntities, openDatabase } from '../src/dump/store.js'

test('greedyLikePattern：归一化词段以 % 连接', () => {
  assert.equal(greedyLikePattern('よつばと!'), '%よつばと%')
  assert.equal(greedyLikePattern('銀河英雄伝説 外伝'), '%銀河英雄伝説%外伝%')
  assert.equal(greedyLikePattern('  '), null)
})

test('extractNameCandidates：处理 JSON-LD 语言标签数组', () => {
  const input = [
    { '@language': 'ja-hrkt', '@value': 'ヨツバ ト !' },
    'よつばと!',
    { '@value': 'Yotsuba&!' },
  ]
  assert.deepEqual(extractNameCandidates(input), ['よつばと!', 'Yotsuba&!'])
  assert.deepEqual(extractNameCandidates('单一名称'), ['单一名称'])
  assert.deepEqual(extractNameCandidates(null), [])
})

test('matchEntities：贪婪查询 → 归一化精确匹配', () => {
  const db = openDatabase(':memory:')
  db.exec(`
    CREATE TABLE variants (entity_id TEXT, kind TEXT, norm TEXT);
    INSERT INTO variants VALUES
      ('s1', 'series', 'よつばと'),
      ('s2', 'series', 'よつばと'),
      ('s3', 'series', 'よつばと 2'),
      ('s4', 'book', 'よつばと');
  `)

  const ids = matchEntities(db, { table: 'variants', kindColumn: 'kind', kindValue: 'series', keyword: 'よつばと!' })
  assert.deepEqual(ids, ['s1', 's2'])

  // kind 过滤
  const books = matchEntities(db, { table: 'variants', kindColumn: 'kind', kindValue: 'book', keyword: 'よつばと' })
  assert.deepEqual(books, ['s4'])

  // 无精确命中时不返回结果（贪婪查询仅缩小候选）
  const none = matchEntities(db, { table: 'variants', kindColumn: 'kind', kindValue: 'series', keyword: '别的作品' })
  assert.deepEqual(none, [])
})
