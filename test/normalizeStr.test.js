import { test } from 'node:test'
import assert from 'node:assert/strict'

import { convertFullToHalf, normalizeBase, normalizeStr, normalizeAuthor, normalizeTag } from '../src/utils/normalizeStr.js'

test('convertFullToHalf：全角字母/数字/标点与全角空格转半角', () => {
  assert.equal(convertFullToHalf('Ｖｏｌ．０１'), 'Vol.01')
  assert.equal(convertFullToHalf('第　３　巻'), '第 3 巻')
  assert.equal(convertFullToHalf(''), '')
  assert.equal(convertFullToHalf(null), '')
})

test('normalizeBase：NFC → 去控制字符 → 小写 → 合并空格', () => {
  assert.equal(normalizeBase('  Hello   World  '), 'hello world')
  assert.equal(normalizeBase('a\u0000b\u001Fc'), 'abc')
  assert.equal(normalizeBase(null), '')
})

test('normalizeStr：标点/符号归为空格，URL 编码先解码', () => {
  assert.equal(normalizeStr('よつばと!'), 'よつばと')
  assert.equal(normalizeStr('Fate/stay night'), 'fate stay night')
  assert.equal(normalizeStr('銀河　英雄伝説  外伝'), '銀河 英雄伝説 外伝')
  // 含 % 的合法 URL 编码会被解码后再归一化
  assert.equal(normalizeStr('%E3%81%8B%E3%81%90%E3%82%84'), 'かぐや')
  // 非法 URL 编码（裸 %）不应抛出
  assert.equal(normalizeStr('100%の彼女'), '100 の彼女')
  assert.equal(normalizeStr(''), '')
})

test('normalizeAuthor：CJK 之间的空白归并，其他空白保留单个，英文首字母大写', () => {
  assert.equal(normalizeAuthor('坂野 杏梨'), '坂野杏梨')
  assert.equal(normalizeAuthor('あずま  きよひこ'), 'あずまきよひこ')
  assert.equal(normalizeAuthor('Akira  Toriyama'), 'Akira Toriyama')
  assert.equal(normalizeAuthor('尾田一郎,'), '尾田一郎')
  // 英文单词首字母大写（空格 / 短横线分隔），含 CJK 则跳过
  assert.equal(normalizeAuthor('toufu'), 'Toufu')
  assert.equal(normalizeAuthor('tou fu'), 'Tou Fu')
  assert.equal(normalizeAuthor('ｏ’ｂｒｉｅｎ'), 'O Brien')
})

test('normalizeTag：保留有语义的标点与符号，英文首字母大写，CJK 跳过', () => {
  assert.equal(normalizeTag('Ｃ＋＋'), 'C++')
  assert.equal(normalizeTag('Sci-Fi'), 'Sci-Fi')
  assert.equal(normalizeTag('Ｒ－１８'), 'R-18')
  assert.equal(normalizeTag(' Slice   of Life '), 'Slice Of Life')
  assert.equal(normalizeTag('ラブコメ'), 'ラブコメ')
})

test('normalizeAuthor：高频日文人名异体字折叠（JRA-VAN 规则）', () => {
  // 冨→富（无 canonical decomposition，必须靠显式映射）
  assert.equal(normalizeAuthor('冨樫義博'), '富樫義博')
  assert.equal(normalizeAuthor('富樫義博'), '富樫義博')
  // 髙→高（无 canonical decomposition）
  assert.equal(normalizeAuthor('髙橋'), '高橋')
  assert.equal(normalizeAuthor('高橋'), '高橋')
  // 邉 / 邊 → 辺（新旧字体，无 canonical decomposition）
  assert.equal(normalizeAuthor('邉'), '辺')
  assert.equal(normalizeAuthor('邊'), '辺')
  assert.equal(normalizeAuthor('辺'), '辺')
  // 﨑→崎（U+FA11 已有 NFC 规范分解，但映射表也覆盖，两者兜底一致）
  assert.equal(normalizeAuthor('﨑'), '崎')
})

test('normalizeAuthor：异体字与空格 / 全角组合', () => {
  assert.equal(normalizeAuthor('冨樫 義博'), '富樫義博')
  assert.equal(normalizeAuthor('冨 樫'), '富樫')
  assert.equal(normalizeAuthor('冨　樫'), '富樫') // 全角空格
  assert.equal(normalizeAuthor('冨樫義博,'), '富樫義博') // 标点转空格
})

test('normalizeAuthor：旧字体折叠', () => {
  assert.equal(normalizeAuthor('舊'), '旧')
  assert.equal(normalizeAuthor('學'), '学')
  assert.equal(normalizeAuthor('國'), '国')
  assert.equal(normalizeAuthor('會'), '会')
  assert.equal(normalizeAuthor('轉'), '転')
  assert.equal(normalizeAuthor('惡'), '悪')
  assert.equal(normalizeAuthor('壓'), '圧')
  assert.equal(normalizeAuthor('證'), '証')
})

test('normalizeAuthor：跨书籍聚合硬约束（异体字变体产生完全相同的规范形）', () => {
  // 任一异体字变体与常用字形必须折叠为同一字符串，否则 Komga 按 name 聚合会重复
  for (const [variant, canonical] of [
    ['冨樫義博', '富樫義博'],
    ['髙橋', '高橋'],
    ['邉', '辺'],
    ['邊', '辺'],
    ['嶋', '島'],
    ['嶌', '島'],
    ['舘', '館'],
    ['會', '会'],
    ['學', '学'],
    ['國', '国'],
    ['轉', '転'],
    ['惡', '悪'],
  ]) {
    assert.equal(
      normalizeAuthor(variant),
      normalizeAuthor(canonical),
      `${variant} 与 ${canonical} 必须折叠为同一规范形`
    )
  }
})

test('normalizeAuthor：未覆盖字符保持原样', () => {
  // 未在映射表中的字形原样保留
  assert.equal(normalizeAuthor('田中太郎'), '田中太郎')
  assert.equal(normalizeAuthor('佐藤'), '佐藤')
  // 未折叠的常用字不被误伤
  assert.equal(normalizeAuthor('橋'), '橋')
  assert.equal(normalizeAuthor('島'), '島')
})

test('normalizeAuthor：异体字折叠后仍含 CJK，跳过首字母大写', () => {
  // foldKanjiVariants 输出仍含 CJK → capitalizeLatin 跳过（不会变成全大写）
  const result = normalizeAuthor('冨樫義博')
  assert.equal(result, '富樫義博')
  assert.equal(result, result.toLowerCase() === result ? result : result)
})

test('normalizeAuthor：英文 + CJK 混合，CJK 存在则跳过首字母大写', () => {
  // "toufu 冨樫" → 折叠 + CJK 归并空格 → "toufu富樫"（CJK_RE 命中 → 跳过首字母大写）
  assert.equal(normalizeAuthor('toufu 冨樫'), 'toufu富樫')
})

test('normalizeTag：当前不折叠异体字（仅保留有语义符号）', () => {
  // 标签里异体字不折叠，保留原字符；CJK 跳过首字母大写
  assert.equal(normalizeTag('冨樫義博'), '冨樫義博')
  // 有语义标点保留 + 全角归半角 + 首字母大写
  assert.equal(normalizeTag('Ｓｃｉ－Ｆｉ'), 'Sci-Fi')
  assert.equal(normalizeTag('Ｃ＋＋'), 'C++')
})