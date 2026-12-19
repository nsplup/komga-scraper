import JSONStream from 'JSONStream'
import { createReadStream } from 'node:fs'
import { readFileSync } from 'node:fs'

/**
 * 流式解析 JSON dump 中的数组元素（基于成熟的社区库 JSONStream）
 *
 * 兼容两种根结构：
 * - {"@graph": [item, ...], "@context": {...}}（JSON-LD，如 MADB dataset）
 * - [item, item, ...]（纯顶层数组）
 *
 * 通过 async generator 逐个产出元素，调用方可边读边入库，
 * 内存占用与文件大小无关
 *
 * @param {string} filePath
 * @yields {object}
 */
export async function* readJsonArrayElements (filePath) {
  // 探测文件头部，选择匹配模式
  let pattern = '*'
  try {
    const { openSync, readSync, closeSync } = await import('node:fs')
    const fd = openSync(filePath, 'r')
    const head = Buffer.alloc(4096)
    const bytes = readSync(fd, head, 0, 4096, 0)
    closeSync(fd)
    if (head.slice(0, bytes).includes('@graph')) {
      pattern = '@graph.*'
    }
  } catch {
    pattern = '*'
  }

  const source = createReadStream(filePath, { encoding: 'utf8' })
  const parser = JSONStream.parse(pattern)

  /** 事件 → async generator 的桥接队列 */
  const queue = []
  let notify = null
  let finished = false
  let failure = null

  const settle = () => {
    if (notify) {
      const resolve = notify
      notify = null
      resolve()
    }
  }

  parser.on('data', item => {
    queue.push(item)
    settle()
  })
  parser.on('end', () => {
    finished = true
    settle()
  })
  const onError = error => {
    failure = error
    finished = true
    settle()
  }
  parser.on('error', onError)
  source.on('error', onError)

  source.pipe(parser)

  while (true) {
    while (queue.length > 0) {
      yield queue.shift()
    }
    if (finished) {
      if (failure !== null) {
        throw failure
      }
      return
    }
    await new Promise(resolve => { notify = resolve })
  }
}
