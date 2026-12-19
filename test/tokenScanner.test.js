import { test } from 'node:test'
import assert from 'node:assert/strict'

import { tokenize, scanInput, NUMERIC_TOKENS } from '../src/parser/tokens.js'

test('tokenize：模板词法扫描为 LITERAL/TOKEN 流', () => {
  assert.deepEqual(tokenize('Vol.%{number}'), [
    { type: 'literal', value: 'Vol.' },
    { type: 'token', name: 'number' },
  ])

  assert.deepEqual(tokenize('%{series} 第%{number}巻'), [
    { type: 'token', name: 'series' },
    { type: 'literal', value: ' 第' },
    { type: 'token', name: 'number' },
    { type: 'literal', value: '巻' },
  ])
})

test('tokenize：模板开头/结尾均为 token 时不产生空 literal', () => {
  assert.deepEqual(tokenize('%{number}'), [{ type: 'token', name: 'number' }])
  assert.deepEqual(tokenize('第%{number}卷'), [
    { type: 'literal', value: '第' },
    { type: 'token', name: 'number' },
    { type: 'literal', value: '卷' },
  ])
})

test('scanInput：用户示例 Vol.%{number} → { volume: "01" }', () => {
  const result = scanInput('Vol.01.cbz', tokenize('Vol.%{number}'))
  assert.equal(result.matched, true)
  assert.equal(result.values.number, '01')
  assert.equal(result.rest, '.cbz')
})

test('scanInput：literal 大小写不敏感', () => {
  const result = scanInput('vol.3', tokenize('Vol.%{number}'))
  assert.equal(result.matched, true)
  assert.equal(result.values.number, '3')
})

test('scanInput：全角数字自动转半角', () => {
  const result = scanInput('Vol.０１', tokenize('Vol.%{number}'))
  assert.equal(result.matched, true)
  assert.equal(result.values.number, '01')
})

test('scanInput：文本 token 懒惰消费至下一个 literal', () => {
  const result = scanInput('かぐや様は告らせたい (3) 特装版', tokenize('%{series} (%{number})'))
  assert.equal(result.matched, true)
  assert.equal(result.values.series, 'かぐや様は告らせたい')
  assert.equal(result.values.number, '3')
  assert.equal(result.rest, '特装版')
})

test('scanInput：末尾文本 token 消费至字符串结束', () => {
  const result = scanInput('ドラえもん 第3巻 特装版', tokenize('%{series} 第%{number}巻'))
  assert.equal(result.matched, true)
  assert.equal(result.values.series, 'ドラえもん')
  assert.equal(result.values.number, '3')
  assert.equal(result.rest, '特装版')
})

test('scanInput：literal 不匹配时返回未命中', () => {
  const result = scanInput('Comic 01', tokenize('Vol.%{number}'))
  assert.equal(result.matched, false)
})

test('scanInput：数字 token 处无数字时返回未命中', () => {
  const result = scanInput('Vol.Special', tokenize('Vol.%{number}'))
  assert.equal(result.matched, false)
})

test('scanInput：卷号为 0 时仍匹配但值不合法（由上层判定置 0）', () => {
  const result = scanInput('Vol.0', tokenize('Vol.%{number}'))
  assert.equal(result.matched, true)
  assert.equal(result.values.number, '0')
})

test('NUMERIC_TOKENS 统一为 number', () => {
  assert.ok(NUMERIC_TOKENS.has('number'))
  assert.equal(NUMERIC_TOKENS.size, 1)
})
