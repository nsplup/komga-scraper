import { createWriteStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { pipeline } from 'node:stream/promises'

import { fetch, ProxyAgent, EnvHttpProxyAgent, Agent, setGlobalDispatcher } from 'undici'

import { createLogger } from './logger.js'

const log = createLogger('HTTP')

/**
 * HTTP 客户端（基于 undici）：
 * - 超时 / 网络错误 / 429 / 5xx 自动重试（指数退避），自动跟随重定向
 * - 代理支持：config.proxy 优先（ProxyAgent），否则使用环境变量
 *   HTTP_PROXY / HTTPS_PROXY / ALL_PROXY / NO_PROXY（EnvHttpProxyAgent）
 *
 * 调试插桩：
 * - 环境变量 HTTP_DEBUG_STATUS 打开指定状态码的响应报文日志，默认关闭。
 *   例：HTTP_DEBUG_STATUS=400 node main.js
 *       HTTP_DEBUG_STATUS=4xx    （整个 4xx 段）
 *       HTTP_DEBUG_STATUS=400,5xx
 *       HTTP_DEBUG_STATUS=*      （所有响应）
 * - 用 response.clone() 读取副本，不消费原响应体，不影响正常调用方。
 */

// ---------- 调试插桩配置 ----------
const DEBUG_STATUS = new Set(
  (process.env.HTTP_DEBUG_STATUS ?? '')
  .split(',')
  .map(s => s.trim().toLowerCase())
  .filter(Boolean)
)
const DEBUG_BODY_MAX_CHARS = Number(process.env.HTTP_DEBUG_MAX_CHARS ?? 4096)

function matchDebugStatus (status) {
  if (DEBUG_STATUS.size === 0) return false
    if (DEBUG_STATUS.has('*')) return true
      const s = String(status)
      if (DEBUG_STATUS.has(s)) return true
        if (DEBUG_STATUS.has(`${s[0]}xx`)) return true // 如 4xx / 5xx
          return false
}

/** 打印指定状态的响应报文（副本），不消费原响应体 */
async function debugLogResponseBody (url, response) {
  if (!matchDebugStatus(response.status)) return
    try {
      const text = await response.clone().text()
      const body = text.length > DEBUG_BODY_MAX_CHARS
      ? `${text.slice(0, DEBUG_BODY_MAX_CHARS)}…（已截断，共 ${text.length} 字符）`
      : text
      log.warn(`HTTP ${response.status} 响应报文（调试）: ${url}\n${body}`)
    } catch (error) {
      log.warn(`读取 HTTP ${response.status} 响应报文失败（调试）: ${url}: ${error.message}`)
    }
}

// ---------- 代理设置 ----------

/** 代理设置（setupProxy 在程序入口处调用一次） */
const proxySettings = { configured: '' }

/**
 * 配置代理调度器
 * - 显式配置 config.proxy：所有请求经该代理
 * - 未配置：EnvHttpProxyAgent 按环境变量决定（NO_PROXY 同样生效）
 */
export function setupProxy (proxyURL) {
  if (typeof proxyURL === 'string') {
    proxySettings.configured = proxyURL.trim()
  }
  if (proxySettings.configured !== '') {
    setGlobalDispatcher(new ProxyAgent(proxySettings.configured))
    log.debug(`使用配置代理: ${proxySettings.configured}`)
  } else {
    setGlobalDispatcher(new EnvHttpProxyAgent())
    log.debug('未配置代理，按环境变量 HTTP_PROXY/HTTPS_PROXY 决定')
  }
}

function sleep (ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/** 大文件下载专用调度器：仅限时响应头，下载体不限时 */
let headersTimeoutAgent = null
function getHeadersTimeoutAgent (timeout) {
  if (headersTimeoutAgent === null) {
    headersTimeoutAgent = new Agent({ headersTimeout: timeout, bodyTimeout: 0 })
  }
  return headersTimeoutAgent
}

function isRetryable (statusCode) {
  return statusCode === 429 || (statusCode >= 500 && statusCode <= 599)
}

/**
 * 带重试的 fetch（自动跟随重定向）
 * @param {string} url
 * @param {object} [options] { method, headers, body }
 * @param {object} [policy] { timeout, retries, bodyUnlimited }
 * @returns {Promise<Response>}
 */
async function requestRaw (url, options = {}, policy = {}) {
  const timeout = policy.timeout ?? 20000
  const retries = policy.retries ?? 2
  // 大文件下载：bodyTimeout 关闭（仅限时响应头），且不使用整体超时信号
  const bodyUnlimited = policy.bodyUnlimited === true

  let lastError = null
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(1000 * attempt)
      try {
        const response = await fetch(url, {
          method: options.method ?? 'GET',
          headers: { 'User-Agent': 'komga-scraper/3.1', ...options.headers },
          body: options.body,
          redirect: 'follow',
          dispatcher: bodyUnlimited ? getHeadersTimeoutAgent(timeout) : undefined,
                                     signal: bodyUnlimited ? undefined : AbortSignal.timeout(timeout),
        })
        if (isRetryable(response.status)) {
          // 重试前先打一份响应体副本（调试用，默认关闭）
          await debugLogResponseBody(url, response)
          await response.body?.cancel()
          lastError = new Error(`HTTP ${response.status}`)
          continue
        }
        // 非重试状态（含 400）：返回前打一份响应体副本
        await debugLogResponseBody(url, response)
        return response
      } catch (error) {
        lastError = error
      }
  }
  throw lastError ?? new Error(`请求失败: ${url}`)
}

/**
 * 请求 JSON 接口
 * @param {string} url
 * @param {object} [options] { method, headers, body }
 * @param {object} [policy] { timeout, retries }
 * @returns {Promise<any>} 解析后的 JSON；响应体为空时返回 null
 */
export async function requestJSON (url, options = {}, policy = {}) {
  const headers = { Accept: 'application/json', ...options.headers }
  const response = await requestRaw(url, { ...options, headers }, policy)
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`HTTP ${response.status}: ${url}`)
  }

  const text = await response.text()
  return text.trim() === '' ? null : JSON.parse(text)
}

/**
 * 下载文件到本地（跟随重定向），边下载边计算 sha256，可校验摘要
 * @param {string} url
 * @param {string} filePath 目标文件路径
 * @param {object} [policy] { timeout, retries, expectedSha256, onProgress(bytes, total) }
 * @returns {Promise<{bytes: number, sha256: string}>}
 */
export async function downloadToFile (url, filePath, policy = {}) {
  const timeout = policy.timeout ?? 60000
  const retries = policy.retries ?? 2

  const response = await requestRaw(url, { method: 'GET' }, { timeout, retries, bodyUnlimited: true })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`HTTP ${response.status}: ${url}`)
  }

  const total = Number(response.headers.get('content-length') ?? 0)
  const hash = createHash('sha256')
  let received = 0
  let lastReport = 0

  async function* hashAndCount (source) {
    for await (const chunk of source) {
      received += chunk.length
      hash.update(chunk)
      if (policy.onProgress && total > 0 && received - lastReport > 8 * 1024 * 1024) {
        lastReport = received
        policy.onProgress(received, total)
      }
      yield chunk
    }
  }

  const writeStream = createWriteStream(filePath)
  await pipeline(hashAndCount(response.body), writeStream)

  const sha256 = hash.digest('hex')
  if (policy.expectedSha256) {
    if (sha256 !== policy.expectedSha256.replace(/^sha256:/, '')) {
      throw new Error(`sha256 校验失败（期望 ${policy.expectedSha256}，实际 ${sha256}）`)
    }
  }

  return { bytes: received, sha256 }
}
