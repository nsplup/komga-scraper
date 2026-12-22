import { resolveUpdatable } from '../providers/index.js'
import { runUpdates } from '../dump/registry.js'
import { createLogger } from '../utils/logger.js'

const log = createLogger('Update')

/**
 * 更新 dump 数据源
 * @param {string[]} names 为空时更新配置中声明了的全部来源
 * @param {{force?: boolean}} [options] force 为 true 时忽略版本比对与本地 zip 复用
 * @returns {Promise<number>} 退出码（任一来源失败则 1）
 */
export async function runDumpUpdate (names, { force = false } = {}) {
  const updatable = resolveUpdatable()
  const targets = names.length > 0
    ? names
    : updatable.map(source => source.name)

  let hasFailure = false
  for (const name of targets) {
    try {
      await runUpdates([name], updatable, { force })
    } catch (error) {
      hasFailure = true
      log.error(`来源 '${name}'${force ? '强制' : ''}更新失败: ${error.message}`)
    }
  }
  return hasFailure ? 1 : 0
}
