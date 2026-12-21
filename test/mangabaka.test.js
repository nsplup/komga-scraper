import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import config from '../src/config/index.js'
import { openDatabase, dataPath } from '../src/dump/store.js'
import { normalizeStr } from '../src/utils/normalizeStr.js'

let dir
before(() => {
  dir = mkdtempSync(join(tmpdir(), 'komga-scraper-mangabaka-'))
  config.dump.dataDir = dir
  // 构造与 MangaBaka dump 同构的最小库（无索引表 → 先走实时归一化兜底路径）
  const db = openDatabase(dataPath('MangaBaka', 'series.sqlite'))
  db.exec(`
    CREATE TABLE series (
      id INTEGER PRIMARY KEY, canonical_url TEXT, description TEXT,
      authors TEXT, artists TEXT, status TEXT, published_start_date TEXT
    );
    CREATE TABLE series_titles (series_id INTEGER, title TEXT, is_primary INTEGER, traits TEXT);
    CREATE TABLE tags (id INTEGER PRIMARY KEY, name TEXT, is_genre INTEGER);
    CREATE TABLE series_tags (series_id INTEGER, tag_id INTEGER, is_spoiler INTEGER, position INTEGER);
    INSERT INTO series VALUES
      (1, 'https://mangabaka.org/1', '简介', '["[著]赤坂アカ"]', '["橋本づつし", 42]', 'Releasing', '2020-06-18'),
      (2, NULL, NULL, 'not-json', NULL, 'ended', NULL);
    INSERT INTO series_titles VALUES
      (1, 'かぐや様は告らせたい', 0, '["native"]'),
      (1, 'Kaguya-sama', 1, '["en"]'),
      (1, 'かぐや様は告らせたい', 1, '["ja"]'),
      (2, 'テスト作品', 1, '["ja"]');
    INSERT INTO tags VALUES (10, 'Romance', 1), (11, 'Staff Pick', 0);
    INSERT INTO series_tags VALUES (1, 10, 0, 0), (1, 11, 0, 1), (2, 10, 1, 0);
  `)
  db.close()
})
after(() => { rmSync(dir, { recursive: true, force: true }) })

const { search } = await import('../src/dump/mangabaka.js')

test('search：系列级数据（标题/简介/作者/标签/状态/出版日/链接）', async () => {
  const result = await search('かぐや様は告らせたい')
  assert.notEqual(result, null)
  assert.equal(result.volumes.size, 0)
  const series = result.series
  assert.equal(series.title, 'かぐや様は告らせたい', '优先 native 标题')
  assert.equal(series.summary, '简介')
  assert.deepEqual(series.authors.map(a => a.name), ['赤坂アカ', '橋本づつし'])
  assert.ok(series.authors.every(a => a.role === 'WRITER'), '角色拉平为 WRITER')
  assert.deepEqual(series.tags, ['Romance'], '仅 Genres 类型且非剧透标签，输出小写规范形')
  assert.equal(series.status, 'ONGOING')
  assert.equal(series.releaseDate, '2020-06-18')
  assert.deepEqual(series.links, [{ label: 'MangaBaka', url: 'https://mangabaka.org/1' }])
})

test('search：别名归一化匹配与脏数据容错', async () => {
  // 英文别名（归一化后大小写/标点不敏感）命中同一系列
  assert.equal((await search('kaguya sama')).series.title, 'かぐや様は告らせたい')
  // 第二个系列：authors 非法 JSON → 空作者；无 canonical_url → 无链接；剧透标签排除；ended → ENDED
  const second = await search('テスト作品')
  assert.notEqual(second, null)
  assert.deepEqual(second.series.authors, [])
  assert.equal(second.series.status, 'ENDED')
  assert.equal(second.series.links, undefined, '无 canonical_url 时不生成链接')
  assert.deepEqual(second.series.tags, [])
  // 无命中 / 空关键词
  assert.equal(await search('不存在的作品'), null)
  assert.equal(await search(''), null)
})

test('search：存在 series_title_index 索引表时走索引路径', async () => {
  const db = openDatabase(dataPath('MangaBaka', 'series.sqlite'))
  db.exec(`
    CREATE TABLE series_title_index (series_id INTEGER NOT NULL, norm TEXT NOT NULL);
    INSERT INTO series_title_index VALUES (1, '${normalizeStr('かぐや様は告らせたい')}');
  `)
  db.close()

  const result = await search('かぐや様は告らせたい!')
  assert.notEqual(result, null)
  assert.equal(result.series.title, 'かぐや様は告らせたい')
  // 有索引表时以索引为准（更新阶段会登记全部语言的标题），不再回退别名表
  assert.equal(await search('Kaguya-sama'), null)
})
