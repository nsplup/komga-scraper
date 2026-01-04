import { z } from 'zod'

// 定义 Schema
const BookSchema = z.object({
  authors: z.array(z.object({
    name: z.string(),
    role: z.string()
  })),
  authorsLock: z.boolean(),
  isbn: z.string(),
  isbnLock: z.boolean(),
  links: z.array(z.object({
    label: z.string(),
    url: z.string()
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
 * @typedef {z.infer<typeof BookSchema>} BookType
 * @param {BookType} data - 输入的对象
 * @returns {BookType} - 返回过滤后的对象
 */

export default function normalizify (data) {
  const result = BookSchema.safeParse(data)
  return result.success ? result.data : {}
}