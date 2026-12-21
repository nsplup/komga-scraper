import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const testDir = dirname(fileURLToPath(import.meta.url))
const lockPath = join(testDir, '..', '.instance.lock')
const lockModule = join(testDir, '../src/utils/instanceLock.js')

/** 启动子进程执行获取锁脚本，返回 { status, stdout, pid } */
function runAcquire (script) {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: testDir,
    timeout: 30000,
    encoding: 'utf8',
  })
  return { status: result.status, stdout: result.stdout.trim(), pid: result.pid }
}

test('instanceLock：子进程可正常获取锁并退出清理', () => {
  const holder = runAcquire(`import { acquireInstanceLock } from '${lockModule}';
     process.exit(acquireInstanceLock() === true ? 0 : 1)`)
  assert.equal(holder.status, 0)
  assert.equal(existsSync(lockPath), false, '退出后锁文件应被清理')
})

test('instanceLock：死亡 PID 残留锁自动接管', () => {
  // 模拟崩溃残留：锁内记录一个几乎不可能存活的 PID
  writeFileSync(lockPath, '9999999')
  try {
    const child = runAcquire(`import { readFileSync } from 'node:fs'
     import { acquireInstanceLock, getLockPath } from '${lockModule}'
     if (acquireInstanceLock() !== true) process.exit(1)
     process.stdout.write(readFileSync(getLockPath(), 'utf8'))`)
    assert.equal(child.status, 0, '持有者已死亡时应接管成功')
    // 接管后锁文件内容应改写为接管进程自身的 PID
    assert.equal(child.stdout, String(child.pid))
  } finally {
    rmSync(lockPath, { force: true })
  }
})

test('instanceLock：持有者仍存活时拒绝启动', () => {
  // 当前测试进程存活：以其 PID 伪造锁，子进程应拒绝启动且不覆盖锁
  writeFileSync(lockPath, String(process.pid))
  try {
    const child = runAcquire(`import { acquireInstanceLock } from '${lockModule}'
     process.exit(acquireInstanceLock() === true ? 0 : 1)`)
    assert.equal(child.status, 1, '存活持有者存在时获取锁应失败')
    assert.equal(readFileSync(lockPath, 'utf8'), String(process.pid), '拒绝启动时不得覆盖现有锁')
  } finally {
    rmSync(lockPath, { force: true })
  }
})
