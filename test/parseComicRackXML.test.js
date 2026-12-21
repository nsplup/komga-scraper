import { test } from 'node:test'
import assert from 'node:assert/strict'

import { parseComicInfo } from '../src/providers/parseComicRackXML.js'

const SAMPLE = `<?xml version="1.0" encoding="utf-8"?>
<ComicInfo xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <Series>よつばと!</Series>
  <Summary>日常系コメディ</Summary>
  <Writer>[著]あずまきよひこ</Writer>
  <Genre>喜剧, 日常</Genre>
  <PublishingStatusTachiyomi>Ongoing</PublishingStatusTachiyomi>
  <LanguageISO>ja</LanguageISO>
  <Year>2003</Year>
</ComicInfo>`

test('parseComicInfo：提取标题/简介/作者/类型/连载状态', () => {
  const info = parseComicInfo(SAMPLE)
  assert.equal(info.title, 'よつばと!')
  assert.equal(info.description, '日常系コメディ')
  assert.equal(info.author, '[著]あずまきよひこ')
  assert.equal(info.genre, '喜剧, 日常')
  assert.equal(info.status, 'Ongoing')
})

test('parseComicInfo：缺失的节点返回空串（parseTagValue 下数字不会漏成空串）', () => {
  const info = parseComicInfo('<ComicInfo><Series>テスト</Series><Year>2003</Year></ComicInfo>')
  assert.equal(info.title, 'テスト')
  assert.equal(info.description, '')
  assert.equal(info.author, '')
  assert.equal(info.genre, '')
  assert.equal(info.status, '')
})

test('parseComicInfo：无 ComicInfo 根节点时返回全空', () => {
  assert.deepEqual(parseComicInfo('<Other><a>1</a></Other>'), {
    title: '', description: '', author: '', genre: '', status: '',
  })
})
