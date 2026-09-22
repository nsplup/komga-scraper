export function convertFullToHalf(str) {
  if (!str) return ""
  return str.replace(/[\uff01-\uff5e]/g, (char) => {
    return String.fromCharCode(char.charCodeAt(0) - 0xfee0)
  }).replace(/\u3000/g, " ") // 特殊处理全角空格
}

export function normalizeStr(input) {
  if (!input) return ''

  // 0. 安全解码：处理可能存在的 URL 编码字符串
  let decodedInput = input
  try {
    // 如果字符串包含 %，尝试解码；不含 % 则无需解码
    if (typeof input === 'string' && input.includes('%')) {
      decodedInput = decodeURIComponent(input)
    }
  } catch (e) {
    // 若解码报错（如存在非法 % 序列），回退使用原字符串
    decodedInput = input
  }

  return convertFullToHalf(decodedInput)
    .normalize('NFC')                         // 1. 统一 Unicode 编码形式
    .replace(/\p{C}/gu, '')                   // 2. 移除不可见/控制字符
    .replace(/[\p{P}\p{Z}\p{S}]/gu, ' ')      // 3. 标点换空格
    .toLocaleLowerCase()                      // 4. 转小写
    .replace(/\s+/g, ' ')                     // 5. 合并空格
    .trim()                                   // 6. 去除首尾空格
}
