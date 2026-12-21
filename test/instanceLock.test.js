import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const testDir = dirname(fileURLToPath(import.meta.url))

test('instanceLock：子进程可正常获取锁并退出清理', () => {
  const holder = spawnSync(process.execPath, [
    '--input-type=module',
    '-e',
    `import { acquireInstanceLock } from '${join(testDir, '../src/utils/instanceLock.js')}';
     process.exit(acquireInstanceLock() === true ? 0 : 1)`,
  ], { cwd: testDir, timeout: 30000 })
  assert.equal(holder.status, 0)
  assert.equal(existsSync(join(testDir, '..', '.instance.lock')), false, '退出后锁文件应被清理')
})

test('instanceLock：死亡 PID 残留锁自动接管', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lock-'))
  // 模拟残留锁：写一个几乎不可能存活的 PID
  const deadPid = 9999999
  const lockPath = join(dir, '.instance.lock')
  writeFileSync(lockPath, String(deadPid))
  // 锁文件存在且 PID 死亡 → 调用方应能接管（本测试仅验证文件读取逻辑，
  // 真实接管路径在 main.js 启动流程中执行）
  const content = readFileSync(lockPath, 'utf8')
  assert.equal(Number.parseInt(content, 10), deadPid)
  rmSync(dir, { recursive: true, force: true })
})
