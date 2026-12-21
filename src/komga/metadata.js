import config from '../config/index.js'
import { komgaHeaders, komgaURL } from './client.js'
import { requestJSON } from '../utils/http.js'
import { createLogger } from '../utils/logger.js'

const log = createLogger('Metadata')
const { request } = config

/**
 * 校验并规范化 ISBN，统一输出 ISBN-13（Komga 只接受 ISBN-13）。
 * - null / undefined / 空串 / 纯空白 → null
 * - 合法 ISBN-10 → 转换为 ISBN-13（前缀 978 + 重算校验位）
 * - 合法 ISBN-13 → 原样返回（去掉空格与连字符）
 * - 校验位错误 / 格式不合法 → null
 */
function normalizeISBN (value) {
  if (value === null || value === undefined) return null
    const raw = String(value).trim()
    if (raw === '') return null

      const s = raw.replace(/[\s-]/g, '').toUpperCase()

      // ISBN-10：9 位数字 + 1 位数字或 X，加权和能被 11 整除
      if (/^\d{9}[\dX]$/.test(s)) {
        let sum = 0
        for (let i = 0; i < 9; i++) sum += (10 - i) * Number(s[i])
          sum += s[9] === 'X' ? 10 : Number(s[9])
          if (sum % 11 !== 0) return null

            // 转 ISBN-13：前缀 978 + 前 9 位，重算第 13 位校验位
            const base = '978' + s.slice(0, 9)
            let sum13 = 0
            for (let i = 0; i < 12; i++) sum13 += Number(base[i]) * (i % 2 === 0 ? 1 : 3)
              const check = (10 - (sum13 % 10)) % 10
              return base + check
      }

      // ISBN-13：13 位数字，奇数位权重 1、偶数位权重 3，总和能被 10 整除
      if (/^\d{13}$/.test(s)) {
        let sum = 0
        for (let i = 0; i < 13; i++) sum += Number(s[i]) * (i % 2 === 0 ? 1 : 3)
          return sum % 10 === 0 ? s : null
      }

      return null
}

/**
 * 更新书籍元数据（PATCH /api/v1/books/{id}/metadata）
 * @param {string} bookId Komga 书籍 ID
 * @param {object} metadata normalizify 后的元数据
 * @returns {Promise<{success: boolean, error?: string}>}
 */
export async function updateBookMetadata (bookId, metadata) {
  const sanitized = { ...metadata }

  // isbn 清理：统一规范化为 ISBN-13 或 null
  sanitized.isbn = normalizeISBN(sanitized.isbn)

  // isbn 为 null 时不要保持 isbnLock: true，避免"锁定空值"触发额外校验
  if (sanitized.isbn === null) {
    sanitized.isbnLock = false
  }

  const body = JSON.stringify(sanitized)

  try {
    await requestJSON(
      komgaURL(`/api/v1/books/${bookId}/metadata`),
                      {
                        method: 'PATCH',
                        headers: komgaHeaders({ 'Content-Type': 'application/json' }),
                      body,
                      },
                      { timeout: request.timeout, retries: 0 }
    )
    return { success: true }
  } catch (error) {
    log.debug(`更新书籍元数据失败: book=${bookId}: ${error.message}\n请求体: ${body}`)
    return { success: false, error: error.message }
  }
}

/** 书籍元数据清空请求体：各字段置空并解除锁定 */
const RESET_BOOK_BODY = JSON.stringify({
  title: null, titleLock: false,
  summary: null, summaryLock: false,
  number: null, numberLock: false,
  numberSort: null, numberSortLock: false,
  releaseDate: null, releaseDateLock: false,
  isbn: null, isbnLock: false,
  authors: [], authorsLock: false,
  tags: [], tagsLock: false,
  links: [], linksLock: false,
})

/**
 * 重置书籍元数据（清空全部字段并解锁）
 * @param {string} bookId
 * @returns {Promise<{success: boolean, error?: string}>}
 */
export async function resetBookMetadata (bookId) {
  try {
    await requestJSON(
      komgaURL(`/api/v1/books/${bookId}/metadata`),
                      {
                        method: 'PATCH',
                        headers: komgaHeaders({ 'Content-Type': 'application/json' }),
                      body: RESET_BOOK_BODY,
                      },
                      { timeout: request.timeout, retries: 0 }
    )
    return { success: true }
  } catch (error) {
    return { success: false, error: error.message }
  }
}
