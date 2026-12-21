const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 }

const envLevel = String(process.env.LOG_LEVEL ?? '').toLowerCase()
let currentLevel = LEVELS[envLevel] !== undefined ? envLevel : 'info'

/**
 * 设置日志级别（debug | info | warn | error）
 * @param {string} level
 */
export function setLogLevel (level) {
  if (LEVELS[level] !== undefined) {
    currentLevel = level
  }
}

/**
 * 判断某级别当前是否启用（debug 模式下 isLevelEnabled('debug') === true）
 * @param {string} level
 * @returns {boolean}
 */
export function isLevelEnabled (level) {
  const target = LEVELS[level]
  if (target === undefined) return false
  return target >= LEVELS[currentLevel]
}

function output (level, prefix, args) {
  if (!isLevelEnabled(level)) return
  const fn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log
  fn(`[${ prefix }]`, ...args)
}

/**
 * 创建一个带来源前缀的 logger
 * @param {string} prefix
 */
export function createLogger (prefix) {
  return {
    debug: (...args) => output('debug', prefix, args),
    info: (...args) => output('info', prefix, args),
    warn: (...args) => output('warn', prefix, args),
    error: (...args) => output('error', prefix, args),
  }
}

export default createLogger