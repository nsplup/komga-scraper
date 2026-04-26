import { join } from 'node:path'
import { parseToMap as bgmParser } from '@bgm38/wiki'
import scraping from "./scraping.js"
import rootPath from "./getRootPath.js"
import greedyify from './greedyify.js'
import isNonEmptyString from './isNonEmptyString.js'
import normalizify from './normalizify.js'
import { normalizeStr, convertFullToHalf } from './normalizeStr.js'

const TARGET_FILE = 'subject.jsonlines'
const TARGET = join(rootPath, 'Data/Bangumi', TARGET_FILE)

function getVol (input) {
  let result = input.match(/\([0-9]+\)/)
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


function judgeName (input, keyword) {
  if (!/\([0-9]+\)/.test(input)) { return false } /** 没有卷标时跳出 */
  else { input = input.replace(/\([0-9]+\)/, '') } /** 先去掉卷标 */
  input = normalizeStr(input)
  keyword = normalizeStr(keyword)
  
  return new RegExp(`^${ keyword }$`).test(input)
}

function pureAuthor (input) {
  input = convertFullToHalf(input)
  return input
    .replace(/[\(\（].+[\)\）]/g, '')
    .replace(/\s/g, '')
}

export default async function main (keyword) {
  const greedyKeyword = greedyify(keyword)
  const results = await scraping(greedyKeyword, TARGET)
  const normalizedResults = {}

  let count = 0
  results.map(({ text }) => JSON.parse(text))
    .filter(({ type, name }) => (
      type === 1 && judgeName(name, keyword)
    ))
    .forEach(item => {
      const { infobox, name, summary, date } = item
      const info = bgmParser(infobox)

      const vol = getVol(name)
      if (vol === 0) {
        console.log('已跳过当前条目')
        return 1
      }
      count += 1
      const infoData = info.data
      const isbn = infoData.get('ISBN')

      let authors = ['作者', '作画', '插图', '原作', '脚本']
        .map(role => { /** value 值可能是数组 */
          if (!infoData.has(role)) { return [] }
          const value = infoData.get(role)
          if (!isNonEmptyString(value) && !Array.isArray(value)) { return [] }
          return [].concat(value)
        })
        .flat(Infinity)
        .map(value => pureAuthor(value))
        .filter(item => isNonEmptyString(item)) /** 排除数组中可能出现的非预期数据 */
      
      authors = Array.from(new Set(authors)) /** 去重 */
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