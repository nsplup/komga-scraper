import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import config from '../src/config/index.js'

const testDir = dirname(fileURLToPath(import.meta.url))

// client.js 在模块加载时读取 baseURL / apiKey，需先改配置再动态导入
config.baseURL = 'http://komga.example:25600/'
config.apiKey = 'secret-key'
const { komgaHeaders, komgaURL } = await import('../src/komga/client.js')

test('komgaURL：去掉 baseURL 末尾斜杠后拼接路径与查询串', () => {
  assert.equal(komgaURL('/api/v1/books', '?page=0&size=100'), 'http://komga.example:25600/api/v1/books?page=0&size=100')
  assert.equal(komgaURL('/api/v1/books'), 'http://komga.example:25600/api/v1/books')
})

test('komgaHeaders：apiKey 有效时附加 X-API-Key，自定义头合并且 Accept 默认 JSON', () => {
  const headers = komgaHeaders({ 'Content-Type': 'application/json' })
  assert.equal(headers.Accept, 'application/json')
  assert.equal(headers['Content-Type'], 'application/json')
  assert.equal(headers['X-API-Key'], 'secret-key')
})

test('komgaHeaders：apiKey 为空时不附加 X-API-Key', () => {
  const child = spawnSync(process.execPath, [
    '--input-type=module',
    '-e',
    `import config from '${join(testDir, '../src/config/index.js')}';
     config.apiKey = '';
     const { komgaHeaders } = await import('${join(testDir, '../src/komga/client.js')}');
     process.stdout.write(JSON.stringify(komgaHeaders()))`,
  ], { cwd: testDir, timeout: 30000, encoding: 'utf8' })
  assert.equal(child.status, 0, child.stderr)
  assert.deepEqual(JSON.parse(child.stdout.trim().split('\n').pop()), { Accept: 'application/json' })
})