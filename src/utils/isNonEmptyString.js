/**
 * 判断输入是否为非空字符串
 * @param {*} input
 * @returns {boolean}
 */
export default function isNonEmptyString (input) {
  return typeof input === 'string' && input.trim().length > 0
}
