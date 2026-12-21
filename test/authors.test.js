import { test } from 'node:test'
import assert from 'node:assert/strict'

import { parseAuthor, dedupeAuthors, dedupeTags, AUTHOR_ROLES } from '../src/metadata/authors.js'

/** parseAuthor 返回数组的便捷断言：取首个或唯一作者 */
function parseOne (raw, defaultRole) {
  const result = parseAuthor(raw, defaultRole)
  return result.length === 1 ? result[0] : result
}

test('parseAuthor：剥离 [著] 前缀', () => {
  assert.deepEqual(parseOne('[著]左藤真通'), { name: '左藤真通', role: AUTHOR_ROLES.WRITER })
  assert.deepEqual(parseOne('[画] someone'), { name: 'someone', role: AUTHOR_ROLES.PENCILLER })
  assert.deepEqual(parseOne('〔作画〕某某'), { name: '某某', role: AUTHOR_ROLES.PENCILLER })
})

test('parseAuthor：叠加前缀', () => {
  assert.deepEqual(parseOne('[著][画]某人'), { name: '某人', role: AUTHOR_ROLES.WRITER })
})

test('parseAuthor：结尾括号角色', () => {
  assert.deepEqual(parseOne('尾玉なみえ（作画）'), { name: '尾玉なみえ', role: AUTHOR_ROLES.PENCILLER })
  assert.deepEqual(parseOne('某人 (著)'), { name: '某人', role: AUTHOR_ROLES.WRITER })
})

test('parseAuthor：冒号形式', () => {
  assert.deepEqual(parseOne('作者：某某'), { name: '某某', role: AUTHOR_ROLES.WRITER })
  assert.deepEqual(parseOne('作画: someone'), { name: 'someone', role: AUTHOR_ROLES.PENCILLER })
})

test('parseAuthor：非角色括号内容不剥离', () => {
  // 括号内容不是角色词时保留
  assert.deepEqual(parseOne('[同人誌]某人'), { name: '[同人誌]某人', role: AUTHOR_ROLES.WRITER })
})

test('parseAuthor：无标记使用默认角色', () => {
  assert.deepEqual(parseOne('あずまきよひこ'), { name: 'あずまきよひこ', role: AUTHOR_ROLES.WRITER })
  assert.deepEqual(parseOne('someone', AUTHOR_ROLES.PENCILLER), { name: 'someone', role: AUTHOR_ROLES.PENCILLER })
})

test('parseAuthor：非法输入返回空数组', () => {
  assert.deepEqual(parseAuthor(''), [])
  assert.deepEqual(parseAuthor(null), [])
  assert.deepEqual(parseAuthor('  '), [])
})

test('dedupeAuthors：拉平 WRITER + 空白归一去重', () => {
  const result = dedupeAuthors([
    { name: 'A', role: 'WRITER' },
    { name: ' A ', role: 'WRITER' },
    { name: 'A', role: 'PENCILLER' },
    { name: 'B', role: 'WRITER' },
    null,
    { name: '', role: 'WRITER' },
  ])
  assert.deepEqual(result, [
    { name: 'A', role: 'WRITER' },
    { name: 'B', role: 'WRITER' },
  ])
})

test('dedupeAuthors：合并空格变体（坂野 杏梨 / 坂野杏梨）', () => {
  const result = dedupeAuthors([
    { name: '坂野 杏梨', role: 'WRITER' },
    { name: '坂野杏梨', role: 'WRITER' },
  ])
  // CJK 相邻空白规范化为无空格写法
  assert.deepEqual(result, [{ name: '坂野杏梨', role: 'WRITER' }])
})

test('parseAuthor：逗号分隔多人拆分', () => {
  const result = parseAuthor('池澤真, 津留崎優')
  assert.deepEqual(result, [
    { name: '池澤真', role: AUTHOR_ROLES.WRITER },
    { name: '津留崎優', role: AUTHOR_ROLES.WRITER },
  ])
})

test('parseAuthor：日语制作角色前缀剥离', () => {
  assert.deepEqual(parseOne('[カバーデザイン]吉村勲'), { name: '吉村勲', role: AUTHOR_ROLES.PENCILLER })
  assert.deepEqual(parseOne('[キャラクター原案]jimmy'), { name: 'jimmy', role: AUTHOR_ROLES.WRITER })
})

test('dedupeTags：trim + 空串过滤 + 大小写不敏感去重', () => {
  assert.deepEqual(
    dedupeTags([' Comedy ', 'comedy', '', 'Slice of Life', null, 'SLICE OF LIFE', '悬念']),
    ['Comedy', 'Slice of Life', '悬念']
  )
})
