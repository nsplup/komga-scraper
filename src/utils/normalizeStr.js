/**
 * 全角字符转半角（含全角空格）
 * @param {string} str
 * @returns {string}
 */
export function convertFullToHalf (str) {
  if (!str) return ''
  return str
    .replace(/[\uff01-\uff5e]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ')
}

/**
 * 标题归一化，用于名称比对：
 * 解码 URL 编码 → 全角转半角 → NFC → 去控制字符 → 标点/符号转空格 → 小写 → 合并空格
 * @param {string} input
 * @returns {string}
 */
export function normalizeStr (input) {
  if (!input) return ''

  let decodedInput = input
  try {
    if (typeof input === 'string' && input.includes('%')) {
      decodedInput = decodeURIComponent(input)
    }
  } catch {
    // 存在非法 % 序列时回退使用原字符串
    decodedInput = input
  }

  return convertFullToHalf(decodedInput)
    .normalize('NFC')
    .replace(/\p{C}/gu, '')
    .replace(/[\p{P}\p{Z}\p{S}]/gu, ' ')
    .toLocaleLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}
