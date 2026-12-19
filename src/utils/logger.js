const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 }

let currentLevel = 'info'

/**
 * 设置日志级别（debug | info | warn | error）
 * @param {string} level
 */
export function setLogLevel (level) {
  if (LEVELS[level] !== undefined) {
    currentLevel = level
  }
}

function output (level, prefix, args) {
  if (LEVELS[level] < LEVELS[currentLevel]) return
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
