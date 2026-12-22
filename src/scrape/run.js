import config from '../config/index.js'
import { resolveUpdatable } from '../providers/index.js'
import { isDumpStale, runUpdates } from '../dump/registry.js'
import { scanLibrary } from '../komga/scanLibrary.js'
import { selectTasks } from './selectTasks.js'
import { scrapeTasks } from './scrapeTasks.js'
import { createLogger } from '../utils/logger.js'

const log = createLogger('Scrape')

/**
 * 按配置检查并更新过期 dump
 * @returns {Promise<boolean>} 是否有来源发生了更新
 */
async function refreshStaleDumps () {
  if (config.dump.updateIntervalDays <= 0) {
    return false
  }

  const updatable = resolveUpdatable()
  const stale = updatable
    .filter(source => isDumpStale(source.name, config.dump.updateIntervalDays))
    .map(source => source.name)

  if (stale.length === 0) {
    log.debug('dump 均未过期，跳过自动更新')
    return false
  }

  log.info(`以下 dump 已过期，自动更新: ${stale.join(', ')}`)
  const results = await runUpdates(stale, updatable)
  return results.some(result => result.updated)
}

/**
 * 刮削主流程：dump 自动更新检查 → 扫描库 → 选取任务 → 刮削
 * @param {{force?: string[]|null, partial?: boolean}} [options]
 * @returns {Promise<number>} 退出码
 */
export async function runScrape ({ force = null, partial = false } = {}) {
  const startedAt = Date.now()

  const dumpsUpdated = await refreshStaleDumps()
  await scanLibrary({})

  const tasks = await selectTasks({ force, partial, dumpsUpdated })
  if (tasks.length === 0) {
    log.info('没有需要处理的任务')
    return 0
  }

  await scrapeTasks(tasks, { startedAt })
  return 0
}
