import { loadConfig } from './loadConfig.js'

/**
 * 配置单例：整个进程只加载并校验一次 config.json
 */
const config = loadConfig()

export default config
