import { fetch } from 'undici'
import config from './getConf.js'

const { baseURL, apiKey } = config

/**
 * 更新书籍元数据
 * @param {string} bookId 
 * @param {Object} metadata 
 */
export async function updateBookMetadata(bookId, metadata) {
  const api = new URL(
    `/api/v1/books/${bookId}/metadata`,
    baseURL
  )
  
  try {
    const response = await fetch(api, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': apiKey
      },
      body: JSON.stringify(metadata),
    })

    // 状态码判断
    if (!response.ok) {
      // 尝试获取错误详情
      const errorDetail = await response.text()
      throw new Error(`HTTP ${response.status}: ${errorDetail}`)
    }

    // 204 无内容返回的处理
    if (response.status === 204) {
      return { success: true }
    }

    return await response.json()
  } catch (error) {
    throw new Error(`[Metadata Update Error]: ${error.message}`)
  }
}