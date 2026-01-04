import {
  getLatestUpdatedAt, getLatestScrapingAt, setLatestScrapingAt
} from './lib/latestAt.js'
import { getAllBooksSince, EARLIEST_DATE } from './lib/getAllBooksSince.js'
import extractSequenceNumber from './lib/extractSequenceNumber.js'
import update from './update.js'
import scrapeFromManual from './lib/scrapeFromManual.js'
import scrapeFromData from './lib/scrapeFromBangumi.js'
import { updateBookMetadata } from './lib/updateBookMetadata.js'


const latestUpdatedAt = getLatestUpdatedAt()
const latestScrapingAt = getLatestScrapingAt()

if (latestUpdatedAt === null) {
  await update()
}

const sinceDate = latestScrapingAt === null ?
  EARLIEST_DATE :
  latestScrapingAt
const tasks = await getAllBooksSince(sinceDate)

if (tasks.length === 0) {
  console.log('没有需要处理的任务 ...')
  process.exit(1)
}

const INFO_CACHE = {}
for (const task of tasks) {
  const { id, seriesTitle, name } = task
  /** 优先使用用户手动维护的数据 */
  let info
  
  if (INFO_CACHE.hasOwnProperty(seriesTitle)) {
    info = INFO_CACHE[seriesTitle]
    console.log(`缓存已命中: ${ seriesTitle }`)
  } else {
    info = await scrapeFromManual(seriesTitle)
  }

  if (info === null) {
    info = await scrapeFromData(seriesTitle)
  }

  /** 都找不到时跳过当前条目 */
  if (info === null) {
    console.log(`找不到元数据: '${ seriesTitle }/${ name }'`)
    continue
  }

  if (!INFO_CACHE.hasOwnProperty(seriesTitle)) {
    INFO_CACHE[seriesTitle] = info
  }

  const sequenceNumber = extractSequenceNumber(name)

  if (info.hasOwnProperty(sequenceNumber)) {
    const metaData = info[sequenceNumber]
    const response = await updateBookMetadata(id, metaData)

    if (response.success !== true) {
      console.log(`更新元数据失败: '${ seriesTitle }/${ name }'`)
      console.log(response)
    }
  } else {
    console.log(`找不到元数据: '${ seriesTitle }/${ name }'`)
  }
}