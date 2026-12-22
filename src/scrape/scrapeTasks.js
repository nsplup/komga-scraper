import config from '../config/index.js'
import { composeSeries, pickVolumeFields, pickSeriesFields } from '../providers/index.js'
import { parseVolume } from '../parser/volumeParser.js'
import { buildVolumeMeta } from '../metadata/schema.js'
import { updateBookMetadata } from '../komga/metadata.js'
import { updateSeriesMetadata } from '../komga/series.js'
import { STATUS, ensureBook, setStatus, setLastScrapingAt } from '../state/scrapeState.js'
import { createLogger } from '../utils/logger.js'

const log = createLogger('Scrape')

/**
 * 刮削主循环：逐本解析卷号、拼装元数据并写回 Komga
 * @param {Array<{id: string, seriesId: string|null, seriesTitle: string, name: string}>} tasks
 * @param {{startedAt?: number}} [options]
 * @returns {Promise<{completed: number, partial: number, failed: number}>}
 */
export async function scrapeTasks (tasks, { startedAt = Date.now() } = {}) {
  /** 系列名 → 拼装结果缓存（同一系列只查询一次各数据源） */
  const seriesCache = new Map()

  /** 拼装一个系列的元数据（带缓存；异常时返回 null） */
  async function getComposedSeries (seriesTitle) {
    if (seriesCache.has(seriesTitle)) {
      return seriesCache.get(seriesTitle)
    }

    let composed = null
    try {
      composed = await composeSeries(seriesTitle)
    } catch (error) {
      log.error(`拼装系列元数据时异常: '${seriesTitle}': ${error.message}`)
    }

    seriesCache.set(seriesTitle, composed)
    return composed
  }

  let completed = 0
  let partial = 0
  let failed = 0

  /** 已写回连载状态的系列（每系列仅一次） */
  const statusWritten = new Set()

  /** 写回系列连载状态（每系列仅一次；失败时允许下次重试） */
  async function writeSeriesStatus (task, seriesTitle) {
    if (task.seriesId === null || statusWritten.has(task.seriesId)) return

    const composed = await getComposedSeries(seriesTitle)
    const seriesFields = pickSeriesFields(composed)
    if (seriesFields === null || seriesFields.fields.status === undefined) return

    statusWritten.add(task.seriesId)
    const response = await updateSeriesMetadata(task.seriesId, { status: seriesFields.fields.status })
    if (response.success !== true) {
      log.warn(`更新系列连载状态失败: '${seriesTitle}': ${response.error ?? ''}`)
      statusWritten.delete(task.seriesId)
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
        // 存在缺失字段的书籍标记为部分完成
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
  return { completed, partial, failed }
}
