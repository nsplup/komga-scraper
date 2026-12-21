import { test } from 'node:test'
import assert from 'node:assert/strict'

import { getField, collectCreators, toText, createTargetDb } from '../src/dump/madb.js'

test('getField：兼容带/不带 schema: 前缀，取首个非空', () => {
  assert.equal(getField({ 'schema:name': 'A', name: 'B' }, ['schema:name', 'name']), 'A')
  assert.equal(getField({ name: 'B' }, ['schema:name', 'name']), 'B')
  assert.equal(getField({ 'schema:name': null, name: 'B' }, ['schema:name', 'name']), 'B')
  assert.equal(getField({}, ['schema:name', 'name']), null)
})

test('toText：字符串/数字/布尔/数组/对象规整为可绑定文本', () => {
  assert.equal(toText(null), null)
  assert.equal(toText(undefined), null)
  assert.equal(toText('   '), null)
  assert.equal(toText(' 2005 '), '2005')
  assert.equal(toText(42), '42')
  assert.equal(toText(true), 'true')
  // 数组：优先取纯字符串元素；否则取语言标签值（忽略 ja-hrkt）
  assert.equal(toText(['x', { '@value': 'y' }]), 'x')
  assert.equal(toText([{ '@language': 'ja-hrkt', '@value': 'ルビ' }, { '@value': '名前' }]), '名前')
  // 无法提取可读名称时退回 JSON 文本
  assert.equal(toText([{ other: 1 }]), JSON.stringify([{ other: 1 }]))
  assert.equal(toText({ a: 1 }), JSON.stringify({ a: 1 }))
})

test('collectCreators：仅收集字符串创作者，去重后角色拉平为 WRITER', () => {
  assert.deepEqual(collectCreators(['尾田一郎', 42, null, '尾田 一郎', '[著]尾田一郎']), [
    { name: '尾田一郎', role: 'WRITER' },
  ])
  assert.deepEqual(collectCreators('あずまきよひこ'), [{ name: 'あずまきよひこ', role: 'WRITER' }])
  assert.deepEqual(collectCreators(null), [])
})

test('createTargetDb：cm101 单行本 / cm104 系列分别入库，别名写入变体表', () => {
  const { target, handleItem, commit } = createTargetDb(':memory:')

  handleItem('cm101', {
    '@id': 'https://example/id/B1',
    'schema:name': [{ '@value': 'よつばと! 1' }],
    'rdfs:label': [{ '@value': 'よつばと! (1)' }],
    'schema:volumeNumber': '1',
    'schema:isbn': '978-4-04-867001-1',
    'schema:datePublished': '2003-08-27',
    'schema:creator': ['あずまきよひこ'],
    'schema:alternativeHeadline': [{ '@value': 'Yotsuba&! 1' }],
  })
  handleItem('cm104', {
    '@id': 'https://example/id/S1',
    'schema:name': [{ '@value': 'よつばと!' }],
    'schema:alternateName': [{ '@value': 'Yotsuba&!' }],
    'schema:creator': ['あずまきよひこ'],
    'schema:numberOfItems': 15,
  })
  handleItem('cm101', { name: 'no-id' }) // 无 @id：忽略
  commit()

  const books = target.prepare('SELECT * FROM books').all()
  assert.equal(books.length, 1)
  assert.equal(books[0].id, 'https://example/id/B1')
  assert.equal(books[0].name, 'よつばと! 1')
  assert.equal(books[0].label, 'よつばと! (1)')
  assert.equal(books[0].volume_number, '1')
  assert.equal(books[0].isbn, '978-4-04-867001-1')
  assert.equal(books[0].date_published, '2003-08-27')
  assert.deepEqual(JSON.parse(books[0].creators_json), [{ name: 'あずまきよひこ', role: 'WRITER' }])

  const series = target.prepare('SELECT * FROM series').all()
  assert.equal(series.length, 1)
  assert.equal(series[0].name, 'よつばと!')
  assert.equal(series[0].number_of_items, '15')

  const variants = target.prepare('SELECT entity_id, kind, norm FROM variants ORDER BY kind, norm').all()
  // name 与 label 归一化后相同（标点归空格）→ INSERT OR IGNORE 去重，仅保留一条
  assert.deepEqual(variants.map(v => [v.kind, v.norm]), [
    ['book', 'yotsuba 1'],
    ['book', 'よつばと 1'],
    ['series', 'yotsuba'],
    ['series', 'よつばと'],
  ])
  assert.ok(variants.every(v => v.entity_id === (v.kind === 'book' ? 'https://example/id/B1' : 'https://example/id/S1')))

  target.close()
})
