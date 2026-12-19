import { test } from 'node:test'
import assert from 'node:assert/strict'

import { buildVolumeMeta, normalizify } from '../src/metadata/schema.js'

test('buildVolumeMeta：volume 为空时 number/numberSort 置 0', () => {
  const meta = buildVolumeMeta({}, { volume: null, volumeNum: null })
  assert.equal(meta.number, '0')
  assert.equal(meta.numberSort, 0)
  assert.equal(meta.numberLock, true)
  assert.equal(meta.numberSortLock, true)
})

test('buildVolumeMeta：卷号不合法（0/负数/NaN）时同样置 0', () => {
  assert.equal(buildVolumeMeta({}, { volume: '0', volumeNum: null }).number, '0')
  assert.equal(buildVolumeMeta({}, { volume: '0', volumeNum: null }).numberSort, 0)
})

test('buildVolumeMeta：正常卷号', () => {
  const meta = buildVolumeMeta({}, { volume: '01', volumeNum: 1 })
  assert.equal(meta.number, '1')
  assert.equal(meta.numberSort, 1)
})

test('buildVolumeMeta：来源显式 number 优先生效', () => {
  const meta = buildVolumeMeta(
    {},
    { volume: '3', volumeNum: 3 },
    { number: '11', numberSort: 11 }
  )
  assert.equal(meta.number, '11')
  assert.equal(meta.numberSort, 11)
})

test('buildVolumeMeta：拼装字段写入对应元数据并锁定', () => {
  const meta = buildVolumeMeta({
    title: 'よつばと!',
    summary: '简介',
    authors: [{ name: 'あずまきよひこ', role: 'WRITER' }],
    releaseDate: '2011-11-28',
    isbn: '9784048860970',
    tags: ['喜剧'],
    links: [{ label: 'MADB', url: 'https://mediaarts-db.artmuseums.go.jp/id/M1064668' }],
  }, { volume: '11', volumeNum: 11 })

  assert.equal(meta.title, 'よつばと!')
  assert.equal(meta.summary, '简介')
  assert.deepEqual(meta.authors, [{ name: 'あずまきよひこ', role: 'WRITER' }])
  assert.equal(meta.releaseDate, '2011-11-28')
  assert.equal(meta.isbn, '9784048860970')
  assert.deepEqual(meta.tags, ['喜剧'])
  assert.equal(meta.titleLock, true)
  assert.equal(meta.authorsLock, true)
  assert.equal(meta.releaseDateLock, true)
  assert.equal(meta.isbnLock, true)
  assert.equal(meta.tagsLock, true)
  assert.equal(meta.linksLock, true)
})

test('buildVolumeMeta：releaseDate 格式非法时被过滤', () => {
  const meta = buildVolumeMeta({ releaseDate: '2011年11月' }, { volume: '1', volumeNum: 1 })
  assert.equal(meta.releaseDate, undefined)
})

test('normalizify：非法输入返回空对象', () => {
  assert.deepEqual(normalizify({ numberSort: 'not-a-number' }), {})
})
