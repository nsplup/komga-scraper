/** 全角字符转半角（含全角空格） */
export function convertFullToHalf (str) {
  if (!str) return ''
  return str
    .replace(/[\uff01-\uff5e]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ')
}

/**
 * 公共归一化基础：全角→半角 → NFC → 去控制字符 → 小写 → 合并空格
 * 三个专用归一化函数共享这一层，保证「基础等价类」一致。
 */
export function normalizeBase (input) {
  if (!input) return ''
  return convertFullToHalf(input)
    .normalize('NFC')
    .replace(/\p{C}/gu, '')
    .toLocaleLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * 标题归一化：URL 解码 → normalizeBase → 标点/符号→空格 → 合并空格
 * 用于贪婪 LIKE 分词 + 精确比对。
 */
export function normalizeStr (input) {
  if (!input) return ''
  let decoded = input
  try {
    if (typeof input === 'string' && input.includes('%')) decoded = decodeURIComponent(input)
  } catch {
    decoded = input
  }
  return normalizeBase(decoded)
    .replace(/[\p{P}\p{Z}\p{S}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * 作者归一化：normalizeBase → 标点/符号→空格 → CJK 间空格归并
 * 等价类：「全角/半角、大小写、标点、CJK 空格差异」都归并。
 * 输出即规范形（key 与输出同源），跨书籍聚合必然一致。
 */
export function normalizeAuthor (input) {
  if (!input) return ''
  return normalizeBase(input)
    .replace(/[\p{P}\p{S}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(?<=[\u3000-\u9FFF\uF900-\uFAFF])\s+|\s+(?=[\u3000-\u9FFF\uF900-\uFAFF])/g, '')
}

/**
 * 标签归一化：仅 normalizeBase（保留标点与符号）
 * C++ / C# / Sci-Fi / R-18 等有语义的符号不能被抹平；
 * 全角/半角、大小写差异仍归并（ＧＡＭＥ → game）。
 */
export function normalizeTag (input) {
  if (!input) return ''
  return normalizeBase(input)
}