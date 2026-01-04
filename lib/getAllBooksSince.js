import { fetch } from 'undici'
import config from './getConf.js'

const { baseURL, apiKey } = config

export const EARLIEST_DATE = new Date(0)

/**
 * 获取所有文件最后修改时间晚于指定日期的书籍
 * @param {Date|string} sinceDate - 起始日期
 */
export async function getAllBooksSince (sinceDate) {
  const targetDate = new Date(sinceDate)
  if (isNaN(targetDate)) {
    throw new Error("无效的日期参数")
  }

  const api = new URL(
    '/api/v1/books/latest',
    baseURL
  )
  
  let allBooks = []
  let currentPage = 0
  const pageSize = 100
  
  console.log(`正在获取完整书籍列表 ...`)

  try {
    while (true) {
      const url = `${api}?page=${currentPage}&size=${pageSize}`
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          'Accept': 'application/json',
          'X-API-Key': apiKey
        }
      })

      if (!response.ok) {
        throw new Error(`请求失败: ${response.status}`)
      }

      const data = await response.json()
      const books = data.content

      if (!books || books.length === 0) {
        break 
      }

      allBooks.push(...books)

      /** 如果 API 标记已经是最后一页，则停止请求 */
      if (data.last === true) {
        break
      }

      currentPage++
    }

    const filteredBooks = allBooks.filter(book => {
      // 某些书可能没有这个字段，如果是 null 或 undefined 则不计入
      if (!book.fileLastModified) return false
      
      const lastModifiedDate = new Date(book.fileLastModified)
      return lastModifiedDate > targetDate
    })

    console.log(`书籍列表总计: ${allBooks.length} 本 ...`)
    console.log(`找到符合条件: ${filteredBooks.length} 本 ...`)
    return filteredBooks

  } catch (error) {
    console.error('获取书籍过程中出错:', error.message)
    process.exit(1)
  }
}