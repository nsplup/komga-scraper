import { acquireInstanceLock } from './src/utils/instanceLock.js'
import { createLogger } from './src/utils/logger.js'
import { parseCliArgs, CliArgsError } from './src/cli/args.js'
import { printHelp, HELP_HINT } from './src/cli/help.js'

const log = createLogger('Main')

/** 解析参数：失败时给出简短提示并退出 */
function parseArgsOrExit () {
  try {
    return parseCliArgs(process.argv.slice(2))
  } catch (error) {
    if (error instanceof CliArgsError) {
      console.error(`参数错误：${error.message}`)
      console.error(HELP_HINT)
      process.exit(1)
    }
    throw error
  }
}

const args = parseArgsOrExit()

// 帮助优先于一切：不触发实例锁、不加载配置文件
if (args.help) {
  printHelp()
  process.exit(0)
}

// 全局独占锁：已有实例运行时拒绝启动（崩溃残留锁按 PID 存活检测自动接管）
if (acquireInstanceLock() !== true) {
  process.exit(1)
}

// --reset 与 --force 同时指定时：--reset 优先执行并退出，--force 本次被忽略
if (args.reset !== null && args.force !== null) {
  log.warn('同时指定了 --reset 与 --force：--reset 优先执行，--force 本次将被忽略')
}

/**
 * 按参数分发命令（互斥，按下列顺序判定）
 * 命令模块懒加载，避免未使用时读取配置与状态库
 * @returns {Promise<number>} 退出码
 */
async function dispatch () {
  if (args.update !== null) {
    const { runDumpUpdate } = await import('./src/commands/update.js')
    return runDumpUpdate(args.update)
  }

  if (args.forceUpdate !== null) {
    const { runDumpUpdate } = await import('./src/commands/update.js')
    return runDumpUpdate(args.forceUpdate, { force: true })
  }

  if (args.reset !== null) {
    const { runReset } = await import('./src/commands/reset.js')
    return runReset(args.reset)
  }

  if (args.list !== null) {
    const { runList } = await import('./src/commands/list.js')
    return runList(args.list)
  }

  const { runScrape } = await import('./src/scrape/run.js')
  return runScrape({ force: args.force, partial: args.partial })
}

try {
  process.exit(await dispatch())
} catch (error) {
  log.error(error.message)
  process.exit(1)
}
