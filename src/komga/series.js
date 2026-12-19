import config from '../config/index.js'
import { komgaHeaders, komgaURL } from './client.js'
import { requestJSON } from '../utils/http.js'

const { request } = config

/** Komga 系列连载状态枚举 */
export const SERIES_STATUSES = new Set(['ONGOING', 'ENDED', 'ABANDONED', 'HIATUS'])

/**
 * 更新系列元数据（PATCH /api/v1/series/{id}/metadata）
 * @param {string} seriesId Komga 系列 ID
 * @param {{status?: string}} metadata 系列级元数据
 * @returns {Promise<{success: boolean, error?: string}>}
 */
export async function updateSeriesMetadata (seriesId, metadata) {
  const payload = {}
  if (metadata.status !== undefined && metadata.status !== null) {
    if (!SERIES_STATUSES.has(metadata.status)) {
      return { success: false, error: `未知的系列状态: ${metadata.status}` }
    }
    payload.status = metadata.status
    payload.statusLock = true
  }
  if (Object.keys(payload).length === 0) {
    return { success: true }
  }

  try {
    await requestJSON(
      komgaURL(`/api/v1/series/${seriesId}/metadata`),
      {
        method: 'PATCH',
        headers: komgaHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      },
      { timeout: request.timeout, retries: 0 }
    )
    return { success: true }
  } catch (error) {
    return { success: false, error: error.message }
  }
}

/**
 * 重置系列连载状态
 * @param {string} seriesId
 * @returns {Promise<{success: boolean, error?: string}>}
 */
export async function resetSeriesMetadata (seriesId) {
  try {
    await requestJSON(
      komgaURL(`/api/v1/series/${seriesId}/metadata`),
      {
        method: 'PATCH',
        headers: komgaHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ status: null, statusLock: false }),
      },
      { timeout: request.timeout, retries: 0 }
    )
    return { success: true }
  } catch (error) {
    return { success: false, error: error.message }
  }
}
