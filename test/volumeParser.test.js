import { test } from 'node:test'
import assert from 'node:assert/strict'

import { parseVolume, parseSeriesTitle, toValidVolume } from '../src/parser/volumeParser.js'

test('parseVolume：用户模板命中并保留零填充', () => {
  const result = parseVolume('Vol.01.cbz', ['Vol.%{number}'])
  assert.equal(result.volumeNum, 1)
  assert.equal(result.volume, '01')
  assert.equal(result.matched, 'Vol.%{number}')
})

test('parseVolume：模板命中但卷号不合法（Vol.0）→ volumeNum 为 null', () => {
  const result = parseVolume('Vol.0.cbz', ['Vol.%{number}'])
  assert.equal(result.volumeNum, null)
  assert.equal(result.matched, 'Vol.%{number}')
})

test('parseVolume：模板按声明顺序尝试', () => {
  const templates = ['%{series} 第%{number}卷', 'Vol.%{number}']
  assert.equal(parseVolume('银英 第3卷', templates).volumeNum, 3)
  assert.equal(parseVolume('Vol.12.cbz', templates).volumeNum, 12)
})

test('parseVolume：无模板时使用内置启发式（兼容原 extractSequenceNumber）', () => {
  assert.equal(parseVolume('vol.5').volumeNum, 5)
  assert.equal(parseVolume('3 银河英雄传说').volumeNum, 3)
  assert.equal(parseVolume('After Vol.2').volumeNum, 10002)
  assert.equal(parseVolume('かぐや様は告らせたい (3)').volumeNum, 3)
  assert.equal(parseVolume('第4巻').volumeNum, 4)
  assert.equal(parseVolume('ドラえもん 7巻').volumeNum, 7)
  assert.equal(parseVolume('15').volumeNum, 15)
  assert.equal(parseVolume('BANGBANG (4).cbz').volumeNum, 4)
})

test('parseVolume：无卷号信息 → volumeNum 为 null（上层置 0）', () => {
  assert.equal(parseVolume('Yotsuba&!').volumeNum, null)
  assert.equal(parseVolume('特装版').volumeNum, null)
  assert.equal(parseVolume('').volumeNum, null)
})

test('parseVolume：全角数字卷号', () => {
  assert.equal(parseVolume('Vol.０３').volumeNum, 3)
})

test('toValidVolume：仅接受正整数', () => {
  assert.equal(toValidVolume('01'), 1)
  assert.equal(toValidVolume('0'), null)
  assert.equal(toValidVolume('-3'), null)
  assert.equal(toValidVolume('abc'), null)
})

test('parseSeriesTitle：拆解「标题 + 卷标 + 子标题」混杂值', () => {
  const result = parseSeriesTitle('かぐや様は告らせたい (3) 特装版')
  assert.equal(result.series, 'かぐや様は告らせたい')
  assert.equal(result.volume, '3')
  assert.equal(result.volumeNum, 3)
  assert.equal(result.subtitle, '特装版')
})

test('parseSeriesTitle：全角括号与全角数字', () => {
  const result = parseSeriesTitle('鋼の錬金術師（４）')
  assert.equal(result.series, '鋼の錬金術師')
  assert.equal(result.volumeNum, 4)
})

test('parseSeriesTitle：「标题 N巻」形式', () => {
  const result = parseSeriesTitle('ドラえもん 第5巻')
  assert.equal(result.series, 'ドラえもん')
  assert.equal(result.volumeNum, 5)
})

test('parseSeriesTitle：无卷标的纯标题', () => {
  const result = parseSeriesTitle('いい夫婦の話')
  assert.equal(result.series, 'いい夫婦の話')
  assert.equal(result.volume, null)
  assert.equal(result.volumeNum, null)
})

test('parseSeriesTitle：卷号 0 视为不合法', () => {
  const result = parseSeriesTitle('テスト (0)')
  assert.equal(result.volume, '0')
  assert.equal(result.volumeNum, null)
})

test('parseSeriesTitle：章节号形式「00007 父の教え」', () => {
  const result = parseSeriesTitle('00007 父の教え')
  assert.equal(result.series, '父の教え')
  assert.equal(result.volume, '00007')
  assert.equal(result.volumeNum, 7)
})
