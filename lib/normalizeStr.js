export function convertFullToHalf (str) {
  if (!str) return ""
  return str.replace(/[\uff01-\uff5e]/g, (char) => {
      return String.fromCharCode(char.charCodeAt(0) - 0xfee0)
  }).replace(/\u3000/g, " ") // 特殊处理全角空格
}

export function normalizeStr (input) {
  if (!input) return ''

  return convertFullToHalf(input)
    .normalize('NFC')                         // 1. 统一 Unicode 编码形式
    .replace(/\p{C}/gu, '')                   // 2. 移除不可见/控制字符
    .replace(/[\p{P}\p{Z}\p{S}]/gu, ' ')      // 3. 标点换空格 (根据需求决定是否保留部分标点)
    .toLocaleLowerCase()                      // 4. 转小写
    .replace(/\s+/g, ' ')                     // 5. 合并空格
    .trim()                                   // 6. 去除首尾空格
}