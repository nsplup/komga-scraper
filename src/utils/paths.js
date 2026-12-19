import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * 项目根目录（src/utils 的上两级）
 */
const rootPath = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

export default rootPath
