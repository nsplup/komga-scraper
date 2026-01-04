import { realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { getDump as update } from './lib/getBangumiDump.js'

export default update

/** 判断是否是直接运行 */
const isDirectRun = import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href

if (isDirectRun) {
  await update()
}