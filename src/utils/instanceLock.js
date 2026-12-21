import { openSync, writeSync, readSync, closeSync, unlinkSync, mkdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

import rootPath from './paths.js'
import { createLogger } from './logger.js'

const log = createLogger('Lock')

/**
 * 全局实例独占锁：
 * - 锁文件位于项目根目录（.instance.lock），内容为持有者 PID
 * - 启动时若锁存在且持有进程仍存活 → 拒绝启动（已有实例在运行）
 * - 进程退出（正常 / 信号）时删除锁文件；非正常退出残留的锁
 *   会因持有 PID 已死亡而被下一次启动自动接管 —— 锁始终可被释放
 */

const LOCK_PATH = join(rootPath, '.instance.lock')

/** 锁文件路径（调试与测试用） */
export function getLockPath () {
  return LOCK_PATH
}

/** 检测 pid 对应进程是否存活（kill -0） */
function isProcessAlive (pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM' // 无权限判定存活，仍视为活着
  }
}

/** 获取锁；被占用时返回 false */
export function acquireInstanceLock () {
  mkdirSync(rootPath, { recursive: true })

  // 已持有（同一进程内重复调用）视为成功
  if (process.env.INSTANCE_LOCK_ACQUIRED === '1') return true

  if (existsQuiet()) {
    const holder = readHolderPid()
    if (holder !== null && isProcessAlive(holder)) {
      log.error(`已有实例在运行（PID ${holder}），本进程退出`)
      return false
    }
    log.warn(`发现残留锁（PID ${holder ?? '未知'} 已死亡），自动接管`)
    unlinkQuiet()
  }

  const fd = openSync(LOCK_PATH, 'w')
  writeSync(fd, String(process.pid))
  closeSync(fd)
  process.env.INSTANCE_LOCK_ACQUIRED = '1'

  // 正常 / 信号退出时清理锁文件
  const release = () => {
    try { unlinkSync(LOCK_PATH) } catch {}
  }
  process.on('exit', release)
  process.on('SIGINT', () => { release(); process.exit(130) })
  process.on('SIGTERM', () => { release(); process.exit(143) })

  log.debug(`实例锁已获取（PID ${process.pid}）`)
  return true
}

function existsQuiet () {
  try { return statSync(LOCK_PATH).isFile() } catch { return false }
}

function readHolderPid () {
  try {
    const fd = openSync(LOCK_PATH, 'r')
    const buf = Buffer.alloc(32)
    const bytes = readSync(fd, buf, 0, 32, 0)
    closeSync(fd)
    const pid = Number.parseInt(buf.slice(0, bytes).toString().trim(), 10)
    return Number.isFinite(pid) && pid > 0 ? pid : null
  } catch {
    return null
  }
}

function unlinkQuiet () {
  try { unlinkSync(LOCK_PATH) } catch {}
}
