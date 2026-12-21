/**
 * 出版日期归一化为 Komga 要求的 YYYY-MM-DD 格式
 * 支持：YYYY-MM-DD、YYYY/MM/DD、YYYY年MM月DD日、YYYY-MM、YYYY年MM月
 * 年份不完整或无法解析时返回 null
 * @param {*} input
 * @returns {string|null}
 */
export function normalizeReleaseDate (input) {
  if (input === null || input === undefined) return null

  let str = String(input).trim()
  if (str === '') return null

  // 中文/日文格式转连字符（「YYYY年MM月」会留下末尾连字符，需去掉）
  str = str
    .replace(/年|\/|\./g, '-')
    .replace(/月/g, '-')
    .replace(/日/g, '')
    .replace(/-+$/, '')

  const m = /^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?$/.exec(str)
  if (!m) return null

  const [, year, month, day] = m
  if (month === undefined) return null // 只有年份，精度不足，放弃
  const mm = month.padStart(2, '0')
  const dd = (day ?? '01').padStart(2, '0')

  const formatted = `${year}-${mm}-${dd}`
  const date = new Date(`${formatted}T00:00:00Z`)
  // Date 会把 2011-02-30 这类越界日期滚动为合法日期，需回比对确认未被改写
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== formatted) return null

  return formatted
}
