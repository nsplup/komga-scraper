import { createWriteStream, createReadStream, existsSync, renameSync, rmSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { pipeline } from 'node:stream/promises'

import { fetch, ProxyAgent, EnvHttpProxyAgent, setGlobalDispatcher } from 'undici'

import { createLogger, isLevelEnabled } from './logger.js'

const log = createLogger('HTTP')

/**
 * HTTP 客户端（基于 undici）：
 * - 超时 / 网络错误 / 429 / 5xx 自动重试（指数退避），自动跟随重定向
 * - 代理支持：config.proxy 优先（ProxyAgent），否则使用环境变量
 *   HTTP_PROXY / HTTPS_PROXY / ALL_PROXY / NO_PROXY（EnvHttpProxyAgent）
 * - 大文件下载：继承代理配置；传输停滞按"不活跃超时"报错；
 *   下载到 .part 临时文件，失败后按 Range 断点续传，校验通过后原子改名
 *
 * 调试日志：
 * - 统一由 logger 的日志级别控制（config.json 的 logLevel 设为 debug 开启）。
 *   debug 级别下会打印响应报文（用 response.clone() 读取副本，不消费原响应体）。
 * - 大文件下载（bodyUnlimited）跳过响应报文打印，避免缓冲整个文件到内存。
 * - 环境变量 HTTP_DOWNLOAD_BODY_TIMEOUT 可调整下载不活跃超时（毫秒），默认 60000。
 */

// ---------- User-Agent 生成 ----------

/** 版本号：npm 环境变量 → package.json → unknown */
const PACKAGE_VERSION = (() => {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
    return typeof pkg.version === 'string' && pkg.version.trim() !== '' ? pkg.version : 'unknown'
  } catch {
    return 'unknown'
  }
})()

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

export function buildUserAgent(meta = {}) {
  const name = sanitizeToken(
    meta.name ?? process.env.APP_NAME ?? 'komga-scraper',
    'komga-scraper'
  )
  const version = sanitizeToken(
    meta.version ?? process.env.APP_VERSION ?? process.env.npm_package_version ?? PACKAGE_VERSION,
    PACKAGE_VERSION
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

// ---------- 调试插桩 ----------
const DEBUG_BODY_MAX_CHARS = 4096

/** 打印响应报文（副本），不消费原响应体。仅在 debug 级别启用时执行 */
async function debugLogResponseBody(url, response) {
  if (!isLevelEnabled('debug')) return
  try {
    const text = await response.clone().text()
    const body = text.length > DEBUG_BODY_MAX_CHARS
      ? `${text.slice(0, DEBUG_BODY_MAX_CHARS)}…（已截断，共 ${text.length} 字符）`
      : text
    log.debug(`HTTP ${response.status} 响应报文: ${url}\n${body}`)
  } catch (error) {
    log.debug(`读取 HTTP ${response.status} 响应报文失败: ${url}: ${error.message}`)
  }
}

// ---------- 代理设置 ----------

const proxySettings = { configured: '' }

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

const DOWNLOAD_BODY_TIMEOUT = Number(process.env.HTTP_DOWNLOAD_BODY_TIMEOUT ?? 60000)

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

async function requestRaw(url, options = {}, policy = {}) {
  const timeout = policy.timeout ?? 20000
  const retries = policy.retries ?? 2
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
        if (!bodyUnlimited) await debugLogResponseBody(url, response)
        await response.body?.cancel()
        lastError = new Error(`HTTP ${response.status}`)
        continue
      }
      if (!bodyUnlimited) await debugLogResponseBody(url, response)
      return response
    } catch (error) {
      lastError = error
    }
  }
  throw lastError ?? new Error(`请求失败: ${url}`)
}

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

export async function downloadToFile(url, filePath, policy = {}) {
  const timeout = policy.timeout ?? 60000
  const retries = policy.retries ?? 2
  const partPath = `${filePath}.part`

  if (!policy.expectedSha256) {
    rmSync(partPath, { force: true })
  }

  let lastError = null

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(1000 * attempt)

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
          await response.body?.cancel()
          rmSync(partPath, { force: true })
          lastError = new Error(`Content-Range 起点与本地不符: ${url}`)
          continue
        } else {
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
        rmSync(partPath, { force: true })
        lastError = new Error(`sha256 校验失败（期望 ${policy.expectedSha256}，实际 ${sha256}）`)
        continue
      }

      renameSync(partPath, filePath)
      return { bytes: received, sha256 }
    } catch (error) {
      lastError = error
    }
  }

  rmSync(partPath, { force: true })
  throw lastError ?? new Error(`下载失败: ${url}`)
}