import { writeFileSync, readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import rootPath from './getRootPath.js'
import isNonEmptyString from './isNonEmptyString.js'

const LATEST_UPDATED_AT = '.LATEST_UPDATED_AT'
const LATEST_SCRAPING_AT = '.LATEST_SCRAPING_AT'

function getLatestAt (target) {
  const filePath = resolve(rootPath, target)
  
  if (!existsSync(filePath)) {
    return null
  }

  try {
    const content = readFileSync(filePath, { encoding: 'utf8' }).trim()
    
    if (!isNonEmptyString(content)) {
      return null
    }

    const timestamp = new Date(content).getTime()
    
    if (isNaN(timestamp)) {
      console.log(`'${ target }' 内容格式非法: "${content}"`)
      return null
    }

    return timestamp
  } catch (e) {
    console.log(`读取或解析 '${ target }' 失败: ${e.message}`)
    return null
  }
}

function setLatestAt (value, target) {
  writeFileSync(
    resolve(rootPath, target),
    value,
    { encoding: 'utf8' }
  )
}

export function getLatestUpdatedAt () {
  return getLatestAt(LATEST_UPDATED_AT)
}

export function setLatestUpdatedAt (value) {
  setLatestAt(value, LATEST_UPDATED_AT)
}

export function getLatestScrapingAt () {
  return getLatestAt(LATEST_SCRAPING_AT)
}

export function setLatestScrapingAt (value) {
  setLatestAt(value, LATEST_SCRAPING_AT)
}