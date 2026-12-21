import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'

import config from '../src/config/index.js'

// komga/metadata.js 与 komga/series.js 依赖的 client.js 在模块加载时读取 baseURL，
// 因此先启动本地假 Komga 并改写配置，再动态导入
config.apiKey = ''
const received = []

const server = http.createServer((req, res) => {
  let body = ''
  req.on('data', chunk => { body += chunk })
  req.on('end', () => {
    received.push({ method: req.method, url: req.url, body: body === '' ? null : JSON.parse(body) })
    // 约定：ID 为 fail 的请求返回 500，用于验证失败路径
    if (req.url.includes('/fail/')) {
      res.writeHead(500)
      res.end('internal error')
      return
    }
    res.writeHead(204)
    res.end()
  })
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
config.baseURL = `http://127.0.0.1:${server.address().port}`
after(() => { server.close() })

const { updateBookMetadata, resetBookMetadata } = await import('../src/komga/metadata.js')
const { updateSeriesMetadata, resetSeriesMetadata } = await import('../src/komga/series.js')

test('updateBookMetadata：ISBN-10 转为 ISBN-13 并保留 isbnLock', async () => {
  received.length = 0
  const result = await updateBookMetadata('book-1', {
    title: 'T', titleLock: true,
    isbn: '0-306-40615-2', isbnLock: true,
  })
  assert.equal(result.success, true)
  assert.equal(received.length, 1)
  assert.equal(received[0].method, 'PATCH')
  assert.equal(received[0].url, '/api/v1/books/book-1/metadata')
  assert.equal(received[0].body.title, 'T')
  assert.equal(received[0].body.isbn, '9780306406157')
  assert.equal(received[0].body.isbnLock, true)
})

test('updateBookMetadata：ISBN 非法或为空时置 null 且解锁 isbnLock', async () => {
  for (const isbn of ['4-06-363357-0', '', null, 'abc']) {
    received.length = 0
    await updateBookMetadata('book-1', { isbn, isbnLock: true })
    assert.equal(received[0].body.isbn, null, `isbn=${isbn}`)
    assert.equal(received[0].body.isbnLock, false, `isbn=${isbn}`)
  }
})

test('updateBookMetadata：合法 ISBN-13 去掉连字符与空格后保留', async () => {
  received.length = 0
  await updateBookMetadata('book-1', { isbn: '978-0-306-40615-7' })
  assert.equal(received[0].body.isbn, '9780306406157')
})

test('updateBookMetadata：Komga 返回 5xx 时返回 success=false 与错误信息', async () => {
  received.length = 0
  const result = await updateBookMetadata('fail', { title: 'T' })
  assert.equal(result.success, false)
  assert.match(result.error, /HTTP 500/)
})

test('resetBookMetadata：PATCH 清空请求体（各字段置空并解锁）', async () => {
  received.length = 0
  const result = await resetBookMetadata('book-2')
  assert.equal(result.success, true)
  assert.equal(received[0].url, '/api/v1/books/book-2/metadata')
  assert.equal(received[0].body.title, null)
  assert.equal(received[0].body.titleLock, false)
  assert.deepEqual(received[0].body.authors, [])
  assert.equal(received[0].body.authorsLock, false)
  assert.equal(received[0].body.isbnLock, false)
  assert.equal(received[0].body.linksLock, false)
})

test('updateSeriesMetadata：未知状态拒绝，不发请求', async () => {
  received.length = 0
  const result = await updateSeriesMetadata('series-1', { status: 'NOT_A_STATUS' })
  assert.equal(result.success, false)
  assert.match(result.error, /未知的系列状态/)
  assert.equal(received.length, 0)
})

test('updateSeriesMetadata：合法状态写入并锁定；空元数据直接成功', async () => {
  received.length = 0
  assert.equal((await updateSeriesMetadata('series-1', {})).success, true)
  assert.equal(received.length, 0)

  const result = await updateSeriesMetadata('series-1', { status: 'ONGOING' })
  assert.equal(result.success, true)
  assert.equal(received[0].url, '/api/v1/series/series-1/metadata')
  assert.deepEqual(received[0].body, { status: 'ONGOING', statusLock: true })
})

test('updateSeriesMetadata：Komga 返回 5xx 时返回 success=false', async () => {
  const result = await updateSeriesMetadata('fail', { status: 'ENDED' })
  assert.equal(result.success, false)
  assert.match(result.error, /HTTP 500/)
})

test('resetSeriesMetadata：清空连载状态并解锁', async () => {
  received.length = 0
  assert.equal((await resetSeriesMetadata('series-1')).success, true)
  assert.deepEqual(received[0].body, { status: null, statusLock: false })
})
