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

  // 中文/日文格式转连字符
  str = str
    .replace(/年|\/|\./g, '-')
    .replace(/月/g, '-')
    .replace(/日/g, '')

  const m = /^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?$/.exec(str)
  if (!m) return null

  const [, year, month, day] = m
  if (month === undefined) return null // 只有年份，精度不足，放弃
  const mm = month.padStart(2, '0')
  const dd = (day ?? '01').padStart(2, '0')

  const date = new Date(`${year}-${mm}-${dd}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return null

  return `${year}-${mm}-${dd}`
}
