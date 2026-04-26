import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import scraping from "./scraping.js"
import rootPath from "./getRootPath.js"
import greedyify from './greedyify.js'
import normalizify from './normalizify.js'
import isNonEmptyString from './isNonEmptyString.js'
import { parseComicInfo } from './parseComicRackXML.js'
import { normalizeStr } from './normalizeStr.js'

const TARGET = join(rootPath, 'Manual')

function normalizifyAuthors (input) {
  return input.split(/\,\s+/)
    .filter(value => isNonEmptyString(value))
    .map(value => {
      value = value.replace(/\s/g, '')
      return { name: value, role: 'WRITER' }
    })
}

function judgeName (input, keyword) {
  input = normalizeStr(input)
  keyword = normalizeStr(keyword)
  
  return new RegExp(`^${ keyword }$`).test(input)
}

export default async function main (keyword) {
  const greedyKeyword = greedyify(keyword)
  const results = await scraping(greedyKeyword, TARGET)

  if (results.length === 0) {
    return null
  }

  let comicInfo
  try {
    const filePath = results[0].file
    const XMLValue = readFileSync(filePath)
    
    comicInfo = parseComicInfo(XMLValue)
  } catch (e) {
    console.log('读取或解析时出现错误')
    return null
  }

  const { title, description, author } = comicInfo

  if (!judgeName(title, keyword)) { return null }
  
  return new Proxy({}, {
    get (target, property, receiver) {
      const number = property
      const numberSort = parseInt(property)

      return normalizify({
        authors: normalizifyAuthors(author), authorsLock: true,
        summary: description, summaryLock: true,
        number, numberLock: true,
        numberSort, numberSortLock: true,
      })
    }
  })
}
