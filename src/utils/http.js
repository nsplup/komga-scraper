import { createWriteStream, createReadStream, existsSync, renameSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { pipeline } from 'node:stream/promises'

import { fetch, ProxyAgent, EnvHttpProxyAgent, setGlobalDispatcher } from 'undici'

import { createLogger } from './logger.js'

const log = createLogger('HTTP')

/**
 * HTTP 客户端（基于 undici）：
 * - 超时 / 网络错误 / 429 / 5xx 自动重试（指数退避），自动跟随重定向
 * - 代理支持：config.proxy 优先（ProxyAgent），否则使用环境变量
 *   HTTP_PROXY / HTTPS_PROXY / ALL_PROXY / NO_PROXY（EnvHttpProxyAgent）
 * - 大文件下载：继承代理配置；传输停滞按"不活跃超时"报错；
 *   下载到 .part 临时文件，失败后按 Range 断点续传，校验通过后原子改名
 *
 * 调试插桩：
 * - 环境变量 HTTP_DEBUG_STATUS 打开指定状态码的响应报文日志，默认关闭。
 *   例：HTTP_DEBUG_STATUS=400 node main.js
 *       HTTP_DEBUG_STATUS=4xx    （整个 4xx 段）
 *       HTTP_DEBUG_STATUS=400,5xx
 *       HTTP_DEBUG_STATUS=*      （所有响应）
 * - 用 response.clone() 读取副本，不消费原响应体，不影响正常调用方。
 * - 环境变量 HTTP_DOWNLOAD_BODY_TIMEOUT 可调整下载不活跃超时（毫秒），默认 60000。
 */

// ---------- User-Agent 生成 ----------

function sanitizeToken(value, fallback = 'unknown') {
  const cleaned = String(value ?? '')
    .trim()
    .replace(/[^A-Za-z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return cleaned || fallback
}

function sanitizeComment(value) {
  return String(value ?? '')
    .trim()
    .replace(/[();]/g, '')
    .replace(/\s+/g, ' ')
}

/**
 * 生成符合 `product/version (comment)` 规范的 User-Agent 字符串
 * @param {object} [meta]
 * @param {string} [meta.name] 应用名称（默认读取环境变量 APP_NAME 或 'komga-scraper'）
 * @param {string} [meta.version] 应用版本（默认读取环境变量 APP_VERSION / npm_package_version 或 '3.1.0'）
 * @param {string[]} [meta.comments] 括号内附加说明，如 ['linux', 'x64', 'node/22']
 * @returns {string}
 */
export function buildUserAgent(meta = {}) {
  const name = sanitizeToken(
    meta.name ?? process.env.APP_NAME ?? 'komga-scraper',
    'komga-scraper'
  )
  const version = sanitizeToken(
    meta.version ?? process.env.APP_VERSION ?? process.env.npm_package_version ?? '3.1.0',
    '3.1.0'
  )
  const runtime = `node/${process.versions?.node ?? 'unknown'}`
  const defaultComments = [process.platform, process.arch, runtime]
  const rawComments = Array.isArray(meta.comments) && meta.comments.length > 0
    ? meta.comments
    : defaultComments

  const comments = rawComments
    .map(sanitizeComment)
    .filter(Boolean)

  return comments.length > 0
    ? `${name}/${version} (${comments.join('; ')})`
    : `${name}/${version}`
}

export const DEFAULT_USER_AGENT = buildUserAgent()

// ---------- 调试插桩配置 ----------
const DEBUG_STATUS = new Set(
  (process.env.HTTP_DEBUG_STATUS ?? '')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean)
)
const DEBUG_BODY_MAX_CHARS = Number(process.env.HTTP_DEBUG_MAX_CHARS ?? 4096)

function matchDebugStatus(status) {
  if (DEBUG_STATUS.size === 0) return false
  if (DEBUG_STATUS.has('*')) return true
  const s = String(status)
  if (DEBUG_STATUS.has(s)) return true
  if (DEBUG_STATUS.has(`${s[0]}xx`)) return true // 如 4xx / 5xx
  return false
}

/** 打印指定状态的响应报文（副本），不消费原响应体 */
async function debugLogResponseBody(url, response) {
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
export function setupProxy(proxyURL) {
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

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

// ---------- 大文件下载调度器 ----------

/**
 * 下载不活跃超时：连续这么久没有收到任何数据即报错（交给重试处理），
 * 而不是无限等待。正常传输只要持续有数据就不会被打断。
 */
const DOWNLOAD_BODY_TIMEOUT = Number(process.env.HTTP_DOWNLOAD_BODY_TIMEOUT ?? 60000)

/**
 * 大文件下载专用调度器：
 * - 必须继承代理配置（显式 dispatcher 会覆盖全局调度器，不能再用裸 Agent 直连）
 * - headersTimeout 限时响应头；bodyTimeout 为有限的不活跃超时
 * - 按「代理配置 + timeout」缓存，避免单例固化首次 timeout
 */
const downloadAgents = new Map()
function getDownloadAgent(timeout) {
  const key = `${proxySettings.configured}|${timeout}`
  let agent = downloadAgents.get(key)
  if (agent === undefined) {
    const opts = { headersTimeout: timeout, bodyTimeout: DOWNLOAD_BODY_TIMEOUT }
    agent = proxySettings.configured !== ''
      ? new ProxyAgent({ uri: proxySettings.configured, ...opts })
      : new EnvHttpProxyAgent(opts)
    downloadAgents.set(key, agent)
  }
  return agent
}

function isRetryable(statusCode) {
  return statusCode === 429 || (statusCode >= 500 && statusCode <= 599)
}

/**
 * 带重试的 fetch（自动跟随重定向）
 * @param {string} url
 * @param {object} [options] { method, headers, body }
 * @param {object} [policy] { timeout, retries, bodyUnlimited }
 * @returns {Promise<Response>}
 */
async function requestRaw(url, options = {}, policy = {}) {
  const timeout = policy.timeout ?? 20000
  const retries = policy.retries ?? 2
  // 大文件下载：bodyTimeout 为不活跃超时（仅限时响应头 + 传输停滞），不使用整体超时信号
  const bodyUnlimited = policy.bodyUnlimited === true

  let lastError = null
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(1000 * attempt)
    try {
      const response = await fetch(url, {
        method: options.method ?? 'GET',
        headers: { 'User-Agent': DEFAULT_USER_AGENT, ...options.headers },
        body: options.body,
        redirect: 'follow',
        dispatcher: bodyUnlimited ? getDownloadAgent(timeout) : undefined,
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
export async function requestJSON(url, options = {}, policy = {}) {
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
 * 校验本地文件的 sha256 是否与期望一致（不存在 / 无期望值 / 读取失败均返回 false）
 * @param {string} filePath
 * @param {string|null|undefined} expectedSha256 可带 "sha256:" 前缀
 * @returns {Promise<boolean>}
 */
export async function verifyFileSha256(filePath, expectedSha256) {
  try {
    if (!expectedSha256 || !existsSync(filePath)) return false
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(filePath)) {
      hash.update(chunk)
    }
    return hash.digest('hex') === String(expectedSha256).replace(/^sha256:/, '')
  } catch {
    return false
  }
}

/**
 * 下载文件到本地（跟随重定向），边下载边计算 sha256，可校验摘要。
 *
 * 可靠性设计：
 * - 先写入 `${filePath}.part`，全部完成且摘要通过后才原子改名为 filePath，
 *   目标路径上永远不会出现半截文件
 * - 传输中途失败（连接重置 / 停滞超时等）按 retries 整体重试；
 *   重试时以 .part 实际落盘字节为准，携带 Range 从断点续传；
 *   服务端忽略 Range（返回 200）时自动从头重下
 * - 提供 expectedSha256 时，上次运行残留的 .part 也可安全续传
 *   （最终整体摘要校验兜底）；未提供时每次调用从头下载
 * - 摘要不符视为失败：丢弃损坏数据后重试
 *
 * @param {string} url
 * @param {string} filePath 目标文件路径
 * @param {object} [policy] { timeout, retries, expectedSha256, onProgress(bytes, total) }
 * @returns {Promise<{bytes: number, sha256: string}>}
 */
export async function downloadToFile(url, filePath, policy = {}) {
  const timeout = policy.timeout ?? 60000
  const retries = policy.retries ?? 2
  const partPath = `${filePath}.part`

  // 无摘要校验时无法确认残留 .part 的完整性与版本，直接清掉从头下载
  if (!policy.expectedSha256) {
    rmSync(partPath, { force: true })
  }

  let lastError = null

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(1000 * attempt)

    // 以 .part 实际落盘字节为准重建续传状态
    // （上一轮失败时网络已收字节可能包含未落盘的缓冲，不能直接用内存计数）
    let received = 0
    let hash = createHash('sha256')
    if (existsSync(partPath)) {
      for await (const chunk of createReadStream(partPath)) {
        received += chunk.length
        hash.update(chunk)
      }
    }
    let lastReport = received

    try {
      const headers = {}
      if (received > 0) headers.Range = `bytes=${received}-`

      const response = await requestRaw(url, { method: 'GET', headers }, { timeout, retries: 0, bodyUnlimited: true })

      // Range 不被接受（残留异常等）：清掉残留，下一轮从头下载
      if (response.status === 416 && received > 0) {
        await response.body?.cancel()
        rmSync(partPath, { force: true })
        lastError = new Error(`HTTP 416（Range 不被接受）: ${url}`)
        continue
      }
      if (!response.ok) {
        await response.body?.cancel()
        throw new Error(`HTTP ${response.status}: ${url}`)
      }

      let append = false
      if (received > 0) {
        const m = /^bytes (\d+)-/.exec(response.headers.get('content-range') ?? '')
        if (response.status === 206 && m && Number(m[1]) === received) {
          append = true
        } else if (response.status === 206) {
          // 206 但起点与本地不符：残留不可信，清掉后从头下载
          await response.body?.cancel()
          rmSync(partPath, { force: true })
          lastError = new Error(`Content-Range 起点与本地不符: ${url}`)
          continue
        } else {
          // 服务端忽略 Range（200 全量）：从头重下
          received = 0
          hash = createHash('sha256')
          lastReport = 0
        }
      }

      const total = Number(response.headers.get('content-length') ?? 0) + (append ? received : 0)

      async function* hashAndCount(source) {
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

      const writeStream = createWriteStream(partPath, { flags: append ? 'a' : 'w' })
      await pipeline(hashAndCount(response.body), writeStream)

      const sha256 = hash.digest('hex')
      if (policy.expectedSha256 && sha256 !== String(policy.expectedSha256).replace(/^sha256:/, '')) {
        // 摘要不符：损坏数据不可信，丢弃后重试（从头下载）
        rmSync(partPath, { force: true })
        lastError = new Error(`sha256 校验失败（期望 ${policy.expectedSha256}，实际 ${sha256}）`)
        continue
      }

      renameSync(partPath, filePath)
      return { bytes: received, sha256 }
    } catch (error) {
      // 保留 .part 与已落盘字节，下一轮尝试 Range 续传
      lastError = error
    }
  }

  rmSync(partPath, { force: true })
  throw lastError ?? new Error(`下载失败: ${url}`)
}