import { XMLParser } from 'fast-xml-parser'

export function parseComicInfo (text) {
  // 1. 配置解析器
  const parser = new XMLParser({
    ignoreAttributes: false, // 是否忽略属性
    trimValues: true,        // 自动去除前后空格
    parseTagValue: true,     // 自动尝试转换数字、布尔值等
  })

  // 2. 解析为 JS 对象
  const jsonObj = parser.parse(text)

  // 3. 获取根节点（ComicInfo）
  const comicData = jsonObj?.ComicInfo

  if (!comicData) return { artist: '' }

  const XMLValue = {
    artist: '', // 初始占位
    title: comicData.Series || '',
    description: comicData.Summary || '',
    author: comicData.Writer || '',
    genre: comicData.Genre || '',
  }

  return XMLValue
}