import config from './src/config/index.js'
import { createLogger } from './src/utils/logger.js'
import { scanLibrary } from './src/komga/scanLibrary.js'
import { getAllBooksSince, EARLIEST_DATE } from './src/komga/books.js'
import { updateBookMetadata, resetBookMetadata } from './src/komga/metadata.js'
import { updateSeriesMetadata, resetSeriesMetadata } from './src/komga/series.js'
import { composeSeries, pickVolumeFields, pickSeriesFields, resolveUpdatable } from './src/providers/index.js'
import { parseVolume } from './src/parser/volumeParser.js'
import { buildVolumeMeta } from './src/metadata/schema.js'
import { runUpdates, isDumpStale } from './src/dump/registry.js'
import { normalizeStr } from './src/utils/normalizeStr.js'
import {
  STATUS,
  ALL_STATUSES,
  ensureBook,
  setStatus,
  listByStatus,
  getRetryTasks,
  getLastScrapingAt,
  setLastScrapingAt,
} from './src/state/scrapeState.js'
import { acquireInstanceLock } from './src/utils/instanceLock.js'

const log = createLogger('Main')

// 全局独占锁：已有实例运行时拒绝启动（崩溃残留锁按 PID 存活检测自动接管）
if (acquireInstanceLock() !== true) {
  process.exit(1)
}

const args = process.argv.slice(2)
const startedAt = Date.now()

// ---------- 参数解析 ----------
function readFlagValues (flag) {
  const index = args.indexOf(flag)
  if (index === -1) return null
    const values = []
    for (let i = index + 1; i < args.length; i++) {
      if (args[i].startsWith('--')) break
        values.push(args[i])
    }
    return values
}

const flagUpdate = args.includes('--update') ? (readFlagValues('--update') ?? []) : null
const flagList = args.includes('--list') ? (readFlagValues('--list') ?? []) : null
const flagPartial = args.includes('--partial')
const flagForce = args.includes('--force')
const forceSeries = flagForce ? (readFlagValues('--force') ?? []) : null
const flagReset = args.includes('--reset') ? (readFlagValues('--reset') ?? []) : null
const flagForceUpdate = args.includes('--force-update') ? (readFlagValues('--force-update') ?? []) : null

// --reset 与 --force 同时指定时：--reset 优先执行并 exit，--force 会被忽略，提前告知用户
if (flagReset !== null && flagForce) {
  log.warn('同时指定了 --reset 与 --force：--reset 优先执行，--force 本次将被忽略')
}

// ---------- --update：更新 dump ----------
if (flagUpdate !== null) {
  const updatable = resolveUpdatable()
  const names = flagUpdate.length > 0
  ? flagUpdate
  : updatable.map(source => source.name)

  let hasFailure = false
  for (const name of names) {
    try {
      await runUpdates([name], updatable)
    } catch (error) {
      hasFailure = true
      log.error(`来源 '${name}' 更新失败: ${error.message}`)
    }
  }
  process.exit(hasFailure ? 1 : 0)
}

// ---------- --force-update：强制更新 dump（忽略版本比对，从头下载到转换） ----------
if (flagForceUpdate !== null) {
  const updatable = resolveUpdatable()
  const names = flagForceUpdate.length > 0
  ? flagForceUpdate
  : updatable.map(source => source.name)

  let hasFailure = false
  for (const name of names) {
    try {
      await runUpdates([name], updatable, { force: true })
    } catch (error) {
      hasFailure = true
      log.error(`来源 '${name}' 强制更新失败: ${error.message}`)
    }
  }
  process.exit(hasFailure ? 1 : 0)
}

// ---------- --reset：一键重置元数据 ----------
if (flagReset !== null) {
  const books = await getAllBooksSince(EARLIEST_DATE)
  const targets = flagReset.length > 0
  ? books.filter(book => flagReset.some(name => normalizeStr(name) === normalizeStr(book.seriesTitle)))
  : books

  if (flagReset.length > 0 && targets.length === 0) {
    log.warn(`未匹配到任何系列: ${flagReset.join(', ')}（请检查名称，归一化精确匹配）`)
  }

  log.info(`重置 ${targets.length} 本书籍元数据${flagReset.length > 0 ? `（系列: ${flagReset.join(', ')}）` : '（全部）'}`)

  // 系列级状态重置（每系列一次）
  const seriesReset = new Set()
  let resetOk = 0
  let resetFailed = 0

  for (const book of targets) {
    const response = await resetBookMetadata(book.id)
    if (response.success !== true) {
      resetFailed += 1
      log.warn(`重置元数据失败: '${book.seriesTitle}/${book.name}': ${response.error}`)
      continue
    }

    if (book.seriesId && !seriesReset.has(book.seriesId)) {
      seriesReset.add(book.seriesId)
      await resetSeriesMetadata(book.seriesId)
    }

    // 队列数据同步：回到 PENDING 队列（携带 seriesId，下次刮削自动重刮）
    ensureBook(book.id, book.seriesId ?? null, book.seriesTitle, book.name)
    setStatus(book.id, STATUS.PENDING, { missingFields: null, error: null })
    resetOk += 1
  }

  if (flagReset.length === 0) {
    // 全量重置：全部书籍回到 PENDING 并把增量时间归零，下次刮削自动全量重刮
    for (const book of targets) {
      ensureBook(book.id, book.seriesId ?? null, book.seriesTitle, book.name)
      setStatus(book.id, STATUS.PENDING, { missingFields: null, error: null })
    }
    setLastScrapingAt(new Date(0).toISOString())
    log.info('全部书籍已回到 PENDING 队列，增量时间归零')
  }

  log.info(`重置完成：成功 ${resetOk}，失败 ${resetFailed}`)
  process.exit(resetFailed > 0 ? 1 : 0)
}

// ---------- --list：列出刮削队列 ----------
if (flagList !== null) {
  const statuses = flagList.length > 0
  ? flagList.map(s => s.toUpperCase()).filter(s => ALL_STATUSES.includes(s))
  : ALL_STATUSES

  const invalid = flagList.filter(s => !ALL_STATUSES.includes(s.toUpperCase()))
  if (invalid.length > 0) {
    log.warn(`未知状态: ${invalid.join(', ')}（可选: ${ALL_STATUSES.join('/')}）`)
  }

  for (const status of statuses) {
    const rows = listByStatus([status])
    console.log(`\n== ${status}（${rows.length} 本） ==`)
    for (const row of rows) {
      const missing = row.missing_fields && row.missing_fields !== '[]'
      ? `  缺失: ${row.missing_fields}`
      : ''
      const error = row.error ? `  错误: ${row.error}` : ''
      console.log(`  [${row.book_id}] ${row.series_title} / ${row.book_name}${missing}${error}`)
    }
  }
  process.exit(0)
}

// ---------- dump 自动更新检查 ----------
const updatable = resolveUpdatable()
let dumpsUpdated = false
if (config.dump.updateIntervalDays > 0) {
  const stale = updatable
  .filter(source => isDumpStale(source.name, config.dump.updateIntervalDays))
  .map(source => source.name)
  if (stale.length > 0) {
    log.info(`以下 dump 已过期，自动更新: ${stale.join(', ')}`)
    const results = await runUpdates(stale, updatable)
    dumpsUpdated = results.some(r => r.updated)
  } else {
    log.debug('dump 均未过期，跳过自动更新')
  }
}

// ---------- 选取刮削任务 ----------
await scanLibrary({})

/** 任务选取：
 * 1. --force（无参数）：全部书籍
 * 2. --force 系列名...：仅指定系列（归一化精确匹配），不触碰增量与其他队列
 * 3. 常规：增量书籍 + FAILED 队列（每次自动重试）+ 重置队列 + PARTIAL 队列（--partial 时）
 */
let tasks = []
let sinceDate

if (flagForce && forceSeries.length === 0) {
  sinceDate = EARLIEST_DATE
  tasks = await getAllBooksSince(sinceDate)
  log.info('--force：重新刮削全部书籍')
} else if (flagForce && forceSeries.length > 0) {
  // --force 指定系列：只重刮指定系列的全量书籍，不带出增量、FAILED、重置队列、PARTIAL
  const normSeries = forceSeries.map(s => normalizeStr(s))
  const allBooks = await getAllBooksSince(EARLIEST_DATE)
  tasks = allBooks.filter(book => normSeries.includes(normalizeStr(book.seriesTitle)))
  log.info(`--force：重新刮削指定系列 ${forceSeries.length} 个（命中 ${tasks.length} 本）`)
} else {
  // 常规：增量 + FAILED 自动重试 + 重置队列 + （--partial 时）PARTIAL
  const lastScrapingAt = getLastScrapingAt()
  sinceDate = lastScrapingAt ?? EARLIEST_DATE
  const incremental = await getAllBooksSince(sinceDate)
  tasks.push(...incremental)

  // PENDING 队列自动处理（新发现书籍 / --reset 重置后的书籍）
  const pending = getRetryTasks([STATUS.PENDING])
  if (pending.length > 0) {
    log.info(`PENDING 队列待处理: ${pending.length} 本`)
    tasks.push(...pending)
  }

  // FAILED 队列自动重试
  tasks.push(...getRetryTasks([STATUS.FAILED]))

  // PARTIAL 队列：--partial 时；或 dump 自动更新后按配置自动重试
  if (flagPartial || (config.dump.autoRetryPartialAfterUpdate === true && dumpsUpdated)) {
    if (!flagPartial && dumpsUpdated) {
      log.info('dump 已自动更新，自动重试 PARTIAL 队列')
    }
    tasks.push(...getRetryTasks([STATUS.PARTIAL]))
  }
}

// 归一化任务（保留 Komga 书籍对象的 seriesId，用于系列状态写回）
tasks = tasks.map(task => ({
  id: task.id,
  seriesId: task.seriesId ?? null,
  seriesTitle: task.seriesTitle,
  name: task.name,
}))

// 去重（同一书籍可能同时来自增量与重试队列）
const seen = new Set()
tasks = tasks.filter(task => {
  if (seen.has(task.id)) return false
    seen.add(task.id)
    return true
})

if (tasks.length === 0) {
  log.info('没有需要处理的任务')
  process.exit(0)
}

// ---------- 刮削主循环 ----------
/** 系列名 → 拼装结果缓存（同一系列只查询一次各数据源） */
const SERIES_CACHE = new Map()

async function getComposedSeries (seriesTitle) {
  if (SERIES_CACHE.has(seriesTitle)) {
    return SERIES_CACHE.get(seriesTitle)
  }

  let composed = null
  try {
    composed = await composeSeries(seriesTitle)
  } catch (error) {
    log.error(`拼装系列元数据时异常: '${seriesTitle}': ${error.message}`)
  }

  SERIES_CACHE.set(seriesTitle, composed)
  return composed
}

let completed = 0
let partial = 0
let failed = 0

/** 已写回连载状态的系列（每系列仅一次） */
const STATUS_WRITTEN = new Set()

/** 写回系列连载状态 */
async function writeSeriesStatus (task, seriesTitle) {
  if (task.seriesId === null || STATUS_WRITTEN.has(task.seriesId)) return
    const composed = await getComposedSeries(seriesTitle)
    const seriesFields = pickSeriesFields(composed)
    if (seriesFields === null || seriesFields.fields.status === undefined) return

      STATUS_WRITTEN.add(task.seriesId)
      const response = await updateSeriesMetadata(task.seriesId, { status: seriesFields.fields.status })
      if (response.success !== true) {
        log.warn(`更新系列连载状态失败: '${seriesTitle}': ${response.error ?? ''}`)
        STATUS_WRITTEN.delete(task.seriesId)
      } else {
        log.info(`系列连载状态已写回: '${seriesTitle}' → ${seriesFields.fields.status}`)
      }
}

for (const task of tasks) {
  const { id, seriesTitle, name } = task

  ensureBook(id, task.seriesId, seriesTitle, name)

  try {
    // 1. 从章节名/文件名中解析卷号（用户模板优先，启发式兜底）
    const parsed = parseVolume(name, config.bookNameTemplates)
    const volKey = parsed.volumeNum !== null ? String(parsed.volumeNum) : '0'

    // 2. 按回退链拼装该系列的元数据
    const composed = await getComposedSeries(seriesTitle)
    const picked = pickVolumeFields(composed, volKey)
    const fields = picked?.fields ?? {}

    if (composed === null) {
      log.info(`找不到元数据: '${seriesTitle}/${name}'`)
    }

    // 3. 构建最终元数据；volume 缺失或不合法时 number/numberSort 置 0
    const metaData = buildVolumeMeta(fields, parsed)

    // 4. 写回 Komga 并更新状态
    const response = await updateBookMetadata(id, metaData)
    if (response.success !== true) {
      setStatus(id, STATUS.FAILED, { error: response.error })
      failed += 1
      log.warn(`更新元数据失败: '${seriesTitle}/${name}'`)
      log.warn(response.error ?? response)
    } else if (composed !== null && picked !== null && picked.missingFields.length > 0) {
      // 输出过警告（存在缺失字段）的书籍标记为部分完成
      setStatus(id, STATUS.PARTIAL, { missingFields: picked.missingFields })
      partial += 1
      log.debug(`部分完成: '${seriesTitle}/${name}' 缺失: ${picked.missingFields.join(', ')}`)
    } else if (composed === null) {
      // 全部来源未命中：视为部分完成（仅有卷号兜底数据）
      setStatus(id, STATUS.PARTIAL, { missingFields: ['<全部字段未命中>'] })
      partial += 1
    } else {
      setStatus(id, STATUS.COMPLETED)
      completed += 1
      log.debug(`已完成: '${seriesTitle}/${name}' (number=${metaData.number})`)
      await writeSeriesStatus(task, seriesTitle)
    }
  } catch (error) {
    setStatus(id, STATUS.FAILED, { error: error.message })
    failed += 1
    log.error(`处理异常: '${seriesTitle}/${name}': ${error.message}`)
  }
}

setLastScrapingAt(new Date().toISOString())

log.info(`本次处理 ${tasks.length} 本：完成 ${completed}，部分完成 ${partial}，失败 ${failed}；耗时 ${Math.floor((Date.now() - startedAt) / 1000)} 秒`)
