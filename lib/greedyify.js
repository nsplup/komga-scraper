import isNonEmptyString from "./isNonEmptyString.js"

function toFullWidth(ch) {
  return String.fromCharCode(ch.charCodeAt(0) + 0xFEE0)
}

function toHalfWidth(ch) {
  return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)
}

export default function greedyify (input) {
  if (!isNonEmptyString(input)) {
    return input
  }

  return input
    .replace(/[\p{P}\p{Z}\p{S}]/gu, ' ')
    .replace(/\s+/g, '.+')
    .replace(/[0-9A-Za-z\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/g, ch => {
      let hw, fw

      // 半角数字
      if (/[0-9]/.test(ch)) {
        hw = ch
        fw = toFullWidth(ch)
      }
      // 全角数字
      else if (/[\uFF10-\uFF19]/.test(ch)) {
        fw = ch
        hw = toHalfWidth(ch)
      }
      // 半角大写字母
      else if (/[A-Z]/.test(ch)) {
        hw = ch
        fw = toFullWidth(ch)
      }
      // 全角大写字母
      else if (/[\uFF21-\uFF3A]/.test(ch)) {
        fw = ch
        hw = toHalfWidth(ch)
      }
      // 半角小写字母
      else if (/[a-z]/.test(ch)) {
        hw = ch
        fw = toFullWidth(ch)
      }
      // 全角小写字母
      else if (/[\uFF41-\uFF5A]/.test(ch)) {
        fw = ch
        hw = toHalfWidth(ch)
      }

      return `[${hw}${fw}]`
    })
}