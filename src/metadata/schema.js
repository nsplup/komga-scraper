import { z } from 'zod'

import { dedupeAuthors, dedupeTags } from './authors.js'

/**
 * Komga 书籍元数据（PATCH /api/v1/books/{id}/metadata 请求体）Schema
 * 所有字段均可省略；lock 字段表示是否锁定该字段不被 Komga 内部刮削覆盖
 */
export const BookSchema = z.object({
  authors: z.array(z.object({
    name: z.string(),
    role: z.string(),
  })),
  authorsLock: z.boolean(),
  isbn: z.string(),
  isbnLock: z.boolean(),
  links: z.array(z.object({
    label: z.string(),
    url: z.string(),
  })),
  linksLock: z.boolean(),
  number: z.string(),
  numberLock: z.boolean(),
  numberSort: z.number(),
  numberSortLock: z.boolean(),
  releaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  releaseDateLock: z.boolean(),
  summary: z.string(),
  summaryLock: z.boolean(),
  tags: z.array(z.string()),
  tagsLock: z.boolean(),
  title: z.string(),
  titleLock: z.boolean(),
}).partial()

/**
 * 过滤出合法的 Komga 元数据字段（非法输入整体丢弃并返回 {}）
 * @param {object} data
 * @returns {object}
 */
export function normalizify (data) {
  const result = BookSchema.safeParse(data)
  return result.success ? result.data : {}
}

/**
 * 由拼装完成的字段 + 卷号构建最终元数据
 *
 * 规则：volume 为空或不合法时，number/numberSort 使用 0
 *
 * @param {object} fields 拼装后的字段 { title, summary, authors, releaseDate, isbn, tags, links }
 * @param {{ volumeNum: number|null, volume: string|null }} parsed 解析出的卷号
 * @param {{ number?: string, numberSort?: number }} explicit 来源显式声明的卷号（可选）
 * @returns {object} normalizify 后的 Komga 元数据
 */
export function buildVolumeMeta (fields, parsed, explicit = {}) {
  // number：优先来源显式值，其次解析值；两者皆无效时置 "0"
  let number = null
  const explicitNumber = typeof explicit.number === 'string' ? explicit.number.trim() : ''
  if (explicitNumber !== '' && Number.isFinite(Number(explicitNumber)) && Number(explicitNumber) > 0) {
    number = explicitNumber
  } else if (parsed.volumeNum !== null) {
    number = `${parsed.volumeNum}`
  }

  // numberSort：优先来源显式值，其次解析值，最后由 number 推导；皆无效时 0
  let numberSort = null
  if (Number.isFinite(explicit.numberSort) && explicit.numberSort > 0) {
    numberSort = explicit.numberSort
  } else if (parsed.volumeNum !== null) {
    numberSort = parsed.volumeNum
  } else if (number !== null) {
    const n = Number(number)
    if (Number.isFinite(n) && n > 0) numberSort = n
  }

  return normalizify({
    number: number ?? '0',
    numberLock: true,
    numberSort: numberSort ?? 0,
    numberSortLock: true,

    title: fields.title,
    titleLock: true,
    summary: fields.summary,
    summaryLock: true,
    authors: Array.isArray(fields.authors) ? dedupeAuthors(fields.authors) : undefined,
    authorsLock: true,
    releaseDate: fields.releaseDate,
    releaseDateLock: true,
    isbn: fields.isbn,
    isbnLock: true,
    tags: Array.isArray(fields.tags) ? dedupeTags(fields.tags) : undefined,
    tagsLock: true,
    links: Array.isArray(fields.links) ? fields.links.filter(l => l && typeof l.url === 'string' && l.url !== '') : undefined,
    linksLock: true,
  })
}
