import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import config from '../src/config/index.js'
import { dataPath } from '../src/dump/store.js'

let dir
before(() => {
  dir = mkdtempSync(join(tmpdir(), 'komga-scraper-bangumi-'))
  config.dump.dataDir = dir
})
after(() => { rmSync(dir, { recursive: true, force: true }) })

// Archive dump 内 infobox 为 wiki 模板字符串（真实形态），tags 为 JSON 字符串化的数组
const WIKI_INFOBOX = `{{Infobox book
|中文名=辉夜大小姐想让我告白 3
|作者=[著]赤坂アカ
|作画=橋本づつし
|出版社=集英社
|ISBN=978-4-08-891559-3
|价格=600 日元
}}`

const SUBJECTS = [
  // 书籍条目：真实 dump 形态（wiki 模板 infobox + JSON 字符串 tags）
  {
    id: 1,
    type: 1,
    name: 'かぐや様は告らせたい (3)',
    name_cn: '辉夜大小姐想让我告白 3',
    date: '2020-06-18',
    summary: '第 3 卷简介',
    infobox: WIKI_INFOBOX,
    tags: JSON.stringify([{ name: '少女' }, { name: ' Comedy ' }, { name: 'comedy' }]),
  },
  // 同卷重复条目：取首个（tags 为已解析数组，覆盖 parseJsonList 的兼容性）
  { id: 2, type: 1, name: 'かぐや様は告らせたい (3)', infobox: '', tags: [] },
  // 非书籍条目：丢弃
  { id: 3, type: 2, name: 'かぐや様は告らせたい', infobox: '', tags: '[]' },
]

test('convertJsonlines → search：仅保留书籍条目，预解析作者/ISBN/标签并按卷匹配', async () => {
  const { convertJsonlines, search } = await import('../src/dump/bangumi.js')

  const jsonl = join(dir, 'subject.jsonlines')
  writeFileSync(jsonl, [
    ...SUBJECTS.map(s => JSON.stringify(s)),
    '{ not json',
    JSON.stringify({ type: 1, name: 'no-id' }),
    '',
  ].join('\n'))

  await convertJsonlines(jsonl)
  const dbPath = dataPath('Bangumi', 'bangumi.db')
  assert.equal(existsSync(dbPath), true)

  const db = new DatabaseSync(dbPath, { readOnly: true })
  const rows = db.prepare('SELECT * FROM subjects').all()
  assert.equal(rows.length, 2, '仅 type=1 且有 id 的条目入库')
  const row = rows[0]
  assert.equal(row.id, 1)
  assert.equal(row.norm_series, 'かぐや様は告らせたい')
  assert.deepEqual(JSON.parse(row.authors_json), [
    { name: '赤坂アカ', role: 'WRITER' },
    { name: '橋本づつし', role: 'WRITER' },
  ])
  assert.equal(row.isbn, '978-4-08-891559-3')
  assert.deepEqual(JSON.parse(row.tags_json), ['少女', 'Comedy'])
  db.close()

  // 按卷标题匹配 → 卷 3；作者来自 infobox，链接指向 Bangumi
  const result = await search('かぐや様は告らせたい (3)')
  assert.notEqual(result, null)
  assert.equal(result.series, null)
  assert.deepEqual([...result.volumes.keys()], ['3'])
  const vol3 = result.volumes.get('3')
  assert.equal(vol3.title, 'かぐや様は告らせたい (3)')
  assert.equal(vol3.number, '3')
  assert.deepEqual(vol3.authors.map(a => a.name), ['赤坂アカ', '橋本づつし'])
  assert.equal(vol3.isbn, '978-4-08-891559-3')
  assert.equal(vol3.releaseDate, '2020-06-18')
  assert.deepEqual(vol3.tags, ['少女', 'Comedy'])
  assert.deepEqual(vol3.links, [{ label: 'Bangumi', url: 'https://bgm.tv/subject/1' }])

  // 系列名 / 中文名变体匹配（归一化后标点与空格不敏感）
  assert.equal((await search('かぐや様は告らせたい')).volumes.get('3').number, '3')
  assert.equal((await search('辉夜大小姐想让我告白 3')).volumes.get('3').number, '3')

  // 无命中
  assert.equal(await search('不存在的作品'), null)
  assert.equal(await search('   '), null)
})