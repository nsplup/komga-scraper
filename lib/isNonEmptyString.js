/**
 * 校验输入是否为非空字符串
 * @param {any} value - 待校验的值
 * @returns {boolean} - 如果是字符串且不为空则返回 true
 */
export default function isNonEmptyString (value) {
  return typeof value === 'string' && value.trim().length > 0
}