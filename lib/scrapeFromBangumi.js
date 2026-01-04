import { join } from 'node:path'
import { parseToMap as bgmParser } from '@bgm38/wiki'
import scraping from "./scraping.js"
import rootPath from "./getRootPath.js"
import greedyify from './greedyify.js'
import isNonEmptyString from './isNonEmptyString.js'
import normalizify from './normalizify.js'

const TARGET_FILE = 'subject.jsonlines'
const TARGET = join(rootPath, 'Data/Bangumi', TARGET_FILE)

function getVol (input) {
  let result = input.match(/\s+\([0-9]+\)$/)
  try {
    if (Array.isArray(result) && isNonEmptyString(result[0])) {
      result = result[0]
      result = parseInt(result.trim().slice(1, -1))
      if (isNaN(result)) { throw new Error(`预期外的 'name' 格式`) }
    } else { throw new Error(`预期外的 'name' 格式`) }
  } catch (e) {
    console.log(`预期外的 'name' 格式: `, input)
    result = 0
  }

  return result
}

export default async function main (keyword) {
  const greedyKeyword = greedyify(keyword)
  const results = await scraping(greedyKeyword, TARGET)
  const normalizedResults = {}

  let count = 0
  results.map(({ text }) => JSON.parse(text))
    .filter(({ type, name }) => (
      type === 1 &&
      new RegExp(greedyKeyword).test(name)
    ))
    .forEach(item => {
      const { infobox, name, summary, date } = item
      const info = bgmParser(infobox)

      const vol = getVol(name)
      if (vol === 0) {
        console.log('已跳过当前条目 ...')
        return 1
      }
      count += 1
      const infoData = info.data
      const isbn = infoData.get('ISBN')

      const authors = ['作者', '作画', '插图', '原作', '脚本']
        .map(role => { /** value 值可能是数组 */
          if (!infoData.has(role)) { return [] }
          const value = infoData.get(role)
          if (!isNonEmptyString(value) && !Array.isArray(value)) { return [] }
          return [].concat(value)
        })
        .flat(Infinity)
        .filter(item => isNonEmptyString(item)) /** 排除数组中可能出现的非预期数据 */
        .map(value => ({ name: value, role: 'WRITER' }))
      
      normalizedResults[vol] = normalizify({
        authors, authorsLock: true,
        summary, summaryLock: true,
        releaseDate: date, releaseDateLock: true,
        isbn, isbnLock: true,
        number: `${ vol }`, numberLock: true,
        numberSort: vol, numberSortLock: true
      })
    })

  return count === 0 ?
    null :
    normalizedResults
}