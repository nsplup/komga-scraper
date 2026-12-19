import http from 'node:http'
import https from 'node:https'

import config from '../config/index.js'
import { createLogger } from '../utils/logger.js'
import { komgaHeaders, komgaRequestJSON } from './client.js'

const log = createLogger('Komga')
const { baseURL } = config

/**
 * 触发 Komga 库扫描，并在扫描彻底完成后返回
 */
export async function scanLibrary (options = {}) {
  const { libraryId, deep = false } = options

  const cleanBaseURL = baseURL.replace(/\/$/, '')

  /** 依次触发扫描 —— REST 请求统一走 komgaRequestJSON，认证由 client.js 负责 */
  const triggerScan = async () => {
    if (libraryId) {
      await komgaRequestJSON(
        `/api/v1/libraries/${libraryId}/scan`,
        { method: 'POST' },
        `?deep=${deep}`
      )
      log.info(`正在扫描库文件 (${libraryId}) ...`)
    } else {
      const libraries = await komgaRequestJSON('/api/v1/libraries', { method: 'GET' })
      for (const lib of libraries) {
        await komgaRequestJSON(
          `/api/v1/libraries/${lib.id}/scan`,
          { method: 'POST' },
          `?deep=${deep}`
        )
        log.info(`正在扫描库文件 (${lib.id}) ...`)
      }
    }
  }

  // 1. 建立 SSE 连接监听扫描任务队列状态
  const urlObject = new URL(`${cleanBaseURL}/sse/v1/events`)
  const client = urlObject.protocol === 'https:' ? https : http

  const sseHeaders = komgaHeaders({ Accept: 'text/event-stream' })

  let sseRequest = null
  let scanTriggered = false
  let resolved = false

  // 等 SSE 真正建立后再触发扫描，避免漏事件
  let markOpened
  const opened = new Promise(resolve => { markOpened = resolve })

  const waitForCompletion = new Promise((resolve, reject) => {
    sseRequest = client.get(urlObject, { headers: sseHeaders }, res => {
      if (res.statusCode !== 200) {
        reject(new Error(`SSE 连接建立失败，状态码: ${res.statusCode}`))
        return
      }
      markOpened()

      let buffer = ''
      res.on('data', chunk => {
        buffer += chunk.toString('utf8')
        const messages = buffer.split('\n\n')
        buffer = messages.pop()

        for (const message of messages) {
          let eventType = 'message'
          let data = ''
          for (const line of message.split('\n')) {
            if (line.startsWith('event:')) {
              eventType = line.slice(6).trim()
            } else if (line.startsWith('data:')) {
              data = line.slice(5).trim()
            }
          }

          if (eventType === 'TaskQueueStatus' && data) {
            try {
              const parsed = JSON.parse(data)
              if (scanTriggered && parsed.count === 0) {
                resolved = true
                log.info('所有扫描任务已结束')
                sseRequest.destroy()
                resolve()
              }
            } catch (error) {
              reject(new Error(`解析 SSE 事件异常: ${error.message}`))
            }
          }
        }
      })

      res.on('close', () => {
        if (!resolved) {
          reject(new Error('SSE 连接在扫描完成前中断'))
        }
      })
    })

    sseRequest.on('error', error => {
      if (!resolved) {
        reject(new Error(`SSE 网络连接错误: ${error.message}`))
      }
    })
  })

  await opened

  try {
    await triggerScan()
    scanTriggered = true
    await waitForCompletion
  } catch (error) {
    if (sseRequest) sseRequest.destroy()
      throw error
  }
}
