import {
  ProxyAgent, setGlobalDispatcher, fetch,
} from 'undici'
import unzipper from 'unzipper'
import { pipeline } from 'node:stream/promises'
import { createWriteStream, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'os'
import config from './getConf.js'
import { getLatestUpdatedAt, setLatestUpdatedAt } from './latestAt.js'
import rootPath from './getRootPath.js'
import isNonEmptyString from './isNonEmptyString.js'
import sha256File from './sha256File.js'

const REPOSITORIES_URL = 'https://raw.githubusercontent.com/bangumi/Archive/refs/heads/master/aux/latest.json'
const TARGET_FILE = 'subject.jsonlines'
const OUTPUT_PATH = 'Data/Bangumi'

const { proxy: proxyURL } = config

if (typeof proxyURL === 'string' && proxyURL.length !== 0) {
  const dispatcher = new ProxyAgent({ uri: proxyURL })
  setGlobalDispatcher(dispatcher)
}

async function extractArchive (path) {
  console.log(`正在提取 '${ TARGET_FILE }' 文件 ...`)
  const archive = await unzipper.Open.file(path)
  const entry = archive.files.find(f => f.path === TARGET_FILE)
  if (!entry) {
    console.log(`Dump 文件中不存在 '${ TARGET_FILE }' ...`)
    process.exit(1)
  }

  const dirPath = join(rootPath, OUTPUT_PATH)
  mkdirSync(dirPath, { recursive: true })

  try {
    const filePath = join(dirPath, TARGET_FILE)
    await pipeline(
      entry.stream(),
      createWriteStream(filePath)
    )
    console.log(`已成功提取至 '${ filePath }' ...`)
  } catch (e) {
    console.log(`提取 '${ TARGET_FILE }' 文件时发生错误 ...`)
    process.exit(1)
  }
}

async function getAux () {
  let res
  try {
    console.log('正在下载 Aux 文件 ...')
    res = await fetch(REPOSITORIES_URL)
    console.log('下载完成 ...')
  } catch (e) {
    console.log('无法获取 AUX 文件 ...')
    process.exit(1)
  }
  let aux = {}

  try {
    aux = await res.json()
  } catch (e) {
    console.log('格式化 AUX 文件错误 ...')
    process.exit(1)
  }

  return aux
}

export async function getDump () {
  const latestUpdatedAt = getLatestUpdatedAt()
  const aux = await getAux()
  const { updated_at, content_type, browser_download_url, name, digest } = aux
  
  if (content_type !== 'application/zip') {
    console.log(`预料外的 'content_type' ...`)
    process.exit(1)
  }

  if (!isNonEmptyString(browser_download_url)) {
    console.log(`不合法的 'browser_download_url' 值 ...`)
    process.exit(1)
  }

  if (!isNonEmptyString(name)) {
    console.log(`不合法的 'name' 值 ...`)
    process.exit(1)
  }

  if (!isNonEmptyString(digest)) {
    console.log(`不合法的 'digest' 值 ...`)
    process.exit(1)
  }

  let newUpdatedAt = null
  try {
    newUpdatedAt = new Date(updated_at).getTime()
  } catch (e) {
    console.log(`转换 'updated_at' 值失败 ...`)
    process.exit(1)
  }

  if (latestUpdatedAt === null || newUpdatedAt > latestUpdatedAt) {
    const tempDir = tmpdir()
    const file = join(tempDir, name)
    let hash = null
    try {
      console.log('正在下载 Dump 文件 ...')
      const res = await fetch(browser_download_url)

      await pipeline(
        res.body,
        createWriteStream(file),
      )
      console.log('下载完成 ...')
    } catch (e) {
      console.log(`下载 '${ name }' 失败 ...`)
      process.exit(1)
    }

    try {
      console.log('正在计算 Dump 文件哈希值 ...')
      hash = await sha256File(file)
    } catch (e) {
      console.log(`计算 '${ name }' 文件哈希值失败 ...`)
      process.exit(1)
    }

    if (`sha256:${ hash }` !== digest) {
      console.log(`'${ name }' 文件哈希值不匹配 ...`)
      process.exit(1)
    }
    console.log('文件哈希值匹配成功 ...')
    await extractArchive(file)
    setLatestUpdatedAt(updated_at)
  } else {
    console.log('Dump 文件无需更新 ...')
  }
}