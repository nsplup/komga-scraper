import { XMLParser } from 'fast-xml-parser'

/**
 * 解析 ComicRack ComicInfo.xml
 * @param {Buffer|string} text XML 内容
 * @returns {{ title: string, description: string, author: string, genre: string, status: string }}
 */
export function parseComicInfo(text) {
  const parser = new XMLParser({
    ignoreAttributes: false,
    trimValues: true,
    parseTagValue: true,
    removeNSPrefix: true,
  })

  const jsonObj = parser.parse(text)
  const comicData = jsonObj?.ComicInfo

  if (!comicData) {
    return { title: '', description: '', author: '', genre: '', status: '' }
  }

  return {
    title: comicData.Series || '',
    description: comicData.Summary || '',
    author: comicData.Writer || '',
    genre: comicData.Genre || '',
    status: comicData.PublishingStatusTachiyomi || '',
  }
}
