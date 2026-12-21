import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// 本地回环地址不走代理（若环境设置了 HTTP_PROXY）
process.env.NO_PROXY = [process.env.NO_PROXY, '127.0.0.1', 'localhost'].filter(Boolean).join(',')
const { buildUserAgent, DEFAULT_USER_AGENT, requestJSON, verifyFileSha256, downloadToFile } = await import('../src/utils/http.js')

let server
let baseUrl
let dir
const hits = []

/** 按路径分发：/flaky 前两次 500；/file 支持 Range；/json 返回 JSON */
const routes = {
  flaky: (req, res) => {
    hits.push(req.url)
    if (hits.length <= 2) {
      res.writeHead(500)
      res.end('boom')
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: true, attempt: hits.length }))
  },
  json: (req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ hello: 'world' }))
  },
  empty: (req, res) => {
    res.writeHead(204)
    res.end()
  },
}

const FILE_BODY = Buffer.from('x'.repeat(64 * 1024) + 'END-OF-FILE')
routes.file = (req, res) => {
  const range = /^bytes=(\d+)-$/.exec(req.headers.range ?? '')
  if (range) {
    const start = Number(range[1])
    res.writeHead(206, { 'Content-Range': `bytes ${start}-${FILE_BODY.length - 1}/${FILE_BODY.length}` })
    res.end(FILE_BODY.subarray(start))
    return
  }
  res.writeHead(200, { 'Content-Length': FILE_BODY.length })
  res.end(FILE_BODY)
}

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'komga-scraper-http-'))
  server = http.createServer((req, res) => {
    const key = req.url.replace(/^\//, '')
    const handler = routes[key] ?? routes.json
    if (key !== 'flaky') hits.push(req.url)
    handler(req, res)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  baseUrl = `http://127.0.0.1:${server.address().port}`
})

after(() => {
  server.close()
  rmSync(dir, { recursive: true, force: true })
})

test('buildUserAgent：名称/版本去非法字符，注释去括号与分号', () => {
  const ua = buildUserAgent({ name: 'My App!', version: '1 0 beta', comments: ['a;b', '(c)'] })
  assert.equal(ua, 'My-App/1-0-beta (ab; c)')
})

test('buildUserAgent：默认版本取自 package.json，而非硬编码', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.ok(DEFAULT_USER_AGENT.startsWith(`komga-scraper/${pkg.version}`), DEFAULT_USER_AGENT)
})

test('requestJSON：429/5xx 按策略重试，成功后解析 JSON', async () => {
  hits.length = 0
  const data = await requestJSON(`${baseUrl}/flaky`, {}, { retries: 2, timeout: 5000 })
  assert.deepEqual(data, { ok: true, attempt: 3 })
  assert.equal(hits.length, 3)
})

test('requestJSON：重试耗尽后抛出最后一次的 HTTP 错误', async () => {
  hits.length = 0
  await assert.rejects(
    requestJSON(`${baseUrl}/flaky`, {}, { retries: 1, timeout: 5000 }),
    /HTTP 500/
  )
})

test('requestJSON：空响应体返回 null', async () => {
  assert.equal(await requestJSON(`${baseUrl}/empty`, {}, { retries: 0, timeout: 5000 }), null)
})

test('verifyFileSha256：摘要一致为 true，支持 sha256: 前缀；不一致/文件不存在为 false', async () => {
  const filePath = join(dir, 'sample.bin')
  writeFileSync(filePath, 'hello world')
  const digest = createHash('sha256').update('hello world').digest('hex')
  assert.equal(await verifyFileSha256(filePath, digest), true)
  assert.equal(await verifyFileSha256(filePath, `sha256:${digest}`), true)
  assert.equal(await verifyFileSha256(filePath, 'deadbeef'), false)
  assert.equal(await verifyFileSha256(join(dir, 'missing.bin'), digest), false)
  assert.equal(await verifyFileSha256(filePath, null), false)
})

test('downloadToFile：完整下载并校验 sha256', async () => {
  const filePath = join(dir, 'full.bin')
  const result = await downloadToFile(`${baseUrl}/file`, filePath, {
    retries: 0,
    timeout: 5000,
    expectedSha256: createHash('sha256').update(FILE_BODY).digest('hex'),
  })
  assert.equal(result.bytes, FILE_BODY.length)
  assert.deepEqual(readFileSync(filePath), FILE_BODY)
  assert.equal(existsSync(`${filePath}.part`), false)
})

test('downloadToFile：存在 .part 时按 Range 断点续传', async () => {
  const filePath = join(dir, 'resume.bin')
  const partPath = `${filePath}.part`
  const receivedBytes = 10 * 1024
  writeFileSync(partPath, FILE_BODY.subarray(0, receivedBytes))

  hits.length = 0
  await downloadToFile(`${baseUrl}/file`, filePath, { retries: 1, timeout: 5000 })
  assert.deepEqual(readFileSync(filePath), FILE_BODY)
  assert.equal(existsSync(partPath), false)
})

test('downloadToFile：sha256 不符时删除 .part 并抛出', async () => {
  const filePath = join(dir, 'corrupt.bin')
  await assert.rejects(
    downloadToFile(`${baseUrl}/file`, filePath, { retries: 0, timeout: 5000, expectedSha256: 'deadbeef' }),
    /sha256 校验失败/
  )
  assert.equal(existsSync(filePath), false)
  assert.equal(existsSync(`${filePath}.part`), false)
})
