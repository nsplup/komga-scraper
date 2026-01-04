import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import rootPath from './getRootPath.js'

const CONF_NAME = 'config.json'
const DEFAULT_CONF = {
  baseURL: 'http://127.0.0.1:25600',
  apiKey: '',
  proxy: '',
}

let config = {}

try {
  const content = readFileSync(
    resolve(
      rootPath,
      CONF_NAME
    ),
    { encoding: 'utf8' }
  )

  config = Object.assign(
    {},
    DEFAULT_CONF,
    JSON.parse(content)
  )
} catch (e) {
  console.log(`加载 '${ CONF_NAME }' 文件失败 ...`)
  config = Object.assign(
    {},
    DEFAULT_CONF
  )
}

export default config