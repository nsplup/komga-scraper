import {
  getLatestUpdatedAt, getLatestScrapingAt, setLatestScrapingAt
} from './lib/latestAt.js'
import { getAllBooksSince, EARLIEST_DATE } from './lib/getAllBooksSince.js'
import extractSequenceNumber from './lib/extractSequenceNumber.js'
import update from './update.js'
import scrapeFromManual from './lib/scrapeFromManual.js'
import scrapeFromData from './lib/scrapeFromBangumi.js'
import { updateBookMetadata } from './lib/updateBookMetadata.js'
import normalizify from './lib/normalizify.js'
import { scanLibrary } from './lib/scanLibrary.js'

const time = Date.now()
let status
const shouldSync = process.argv.slice(2).includes('--sync')
const latestUpdatedAt = getLatestUpdatedAt()
let latestScrapingAt = process.argv.slice(2).includes('--force') ?
  null :
  getLatestScrapingAt()

if (shouldSync || latestUpdatedAt === null) {
  status = await update()
}

switch (status) {
  case 1: /** DUMP 文件更新后从头刮削一遍 */
    latestScrapingAt = null
    break
  case null: /** update 函数出错时手动退出 */
    process.exit(1)
}

const sinceDate = latestScrapingAt === null ?
  EARLIEST_DATE :
  latestScrapingAt

await scanLibrary({})

const tasks = await getAllBooksSince(sinceDate)

if (tasks.length === 0) {
  console.log('没有需要处理的任务')
  process.exit(0)
}

const INFO_CACHE = {}
for (const task of tasks) {
  const { id, seriesTitle, name } = task
  let info = INFO_CACHE[seriesTitle]
  
  if (info === undefined) {
    /** 优先使用用户手动维护的数据 */
    info = await scrapeFromManual(seriesTitle)
  }

  if (info === null) {
    info = await scrapeFromData(seriesTitle)
  }

  if (INFO_CACHE[seriesTitle] === undefined && info !== null) {
    INFO_CACHE[seriesTitle] = info
  }

  const sequenceNumber = extractSequenceNumber(name)

  let metaData = info === null ?
    undefined :
    info[sequenceNumber]
  if (metaData === undefined) {
    metaData = normalizify({
      number: `${ sequenceNumber }`, numberLock: true,
      numberSort: sequenceNumber, numberSortLock: true,
    })
    console.log(`找不到元数据: '${ seriesTitle }/${ name }'`)
  }
  const response = await updateBookMetadata(id, metaData)

  if (response.success !== true) {
    console.log(`更新元数据失败: '${ seriesTitle }/${ name }'`)
    console.log(response)
  }
}

setLatestScrapingAt(new Date().toISOString())

console.log(`耗时: ${ Math.floor((Date.now() - time) / 1000) } 秒`)