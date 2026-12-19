import { komgaRequestJSON } from './client.js'
import { createLogger } from '../utils/logger.js'

const log = createLogger('Komga')

export const EARLIEST_DATE = new Date(0)

/**
 * 获取所有文件最后修改时间晚于指定日期的书籍（自动翻页）
 * @param {Date|string} sinceDate 起始日期
 * @returns {Promise<Array>} Komga 书籍对象数组
 */
export async function getAllBooksSince (sinceDate) {
  const targetDate = new Date(sinceDate)
  if (Number.isNaN(targetDate.getTime())) {
    throw new Error('无效的日期参数')
  }

  let allBooks = []
  let currentPage = 0
  const pageSize = 100

  log.info('正在获取完整书籍列表 ...')

  while (true) {
    const data = await komgaRequestJSON(
      '/api/v1/books/latest',
      { method: 'GET' },
      `?page=${currentPage}&size=${pageSize}`
    )

    const books = data?.content ?? []
    if (books.length === 0) break

    allBooks.push(...books)

    if (data.last === true) break
    currentPage++
  }

  const filteredBooks = allBooks.filter(book => {
    // 某些书可能没有该字段，为 null/undefined 时不计入
    if (!book.fileLastModified) return false
    return new Date(book.fileLastModified) > targetDate
  })

  log.info(`书籍列表总计: ${allBooks.length} 本`)
  log.info(`找到符合条件: ${filteredBooks.length} 本`)
  return filteredBooks
}
