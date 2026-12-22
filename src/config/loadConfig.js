import { readFileSync } from 'node:fs'
import { z } from 'zod'
import rootPath from '../utils/paths.js'
import { setupProxy } from '../utils/http.js'
import { setLogLevel } from '../utils/logger.js'

const CONFIG_NAME = 'config.json'

/** 可声明来源的字段集合（对应 Komga 书籍/系列元数据字段；卷号 number/numberSort 不由来源提供，始终以书籍名解析为准） */
export const FIELD_NAMES = [
  'title', 'summary', 'authors', 'releaseDate', 'isbn', 'tags', 'links', 'status',
]

const fieldArraySchema = z.array(z.enum(FIELD_NAMES))

const configSchema = z.object({
  /** Komga 服务器地址 */
  baseURL: z.string().url().default('http://127.0.0.1:25600'),
  /** Komga API Key */
  apiKey: z.string().default(''),
  /** HTTP 代理地址（优先于环境变量 HTTP_PROXY/HTTPS_PROXY），留空时使用环境变量 */
  proxy: z.string().default(''),
  /** 日志级别：debug | info | warn | error */
  logLevel: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  request: z.object({
    /** 单次请求超时（毫秒） */
    timeout: z.number().int().positive().default(20000),
    /** 网络错误 / 429 / 5xx 重试次数 */
    retries: z.number().int().min(0).max(5).default(2),
  }).prefault({}),
  /** dump 数据更新 */
  dump: z.object({
    /** 自动更新间隔（天）；0 表示关闭自动更新，--update 仍可手动触发 */
    updateIntervalDays: z.number().int().min(0).max(365).default(7),
    /** dump 自动更新后自动重试 PARTIAL 队列 */
    autoRetryPartialAfterUpdate: z.boolean().default(true),
    /** dump 与状态数据的存放目录（相对项目根） */
    dataDir: z.string().default('Data'),
  }).prefault({}),
  /**
   * Komga 书籍文件名/章节名的卷号提取模板（按序尝试）
   * 语法：固定文本 + %{token}，数字 token 仅 number，其余为文本 token
   * 示例："Vol.%{number}" 匹配 "Vol.01.cbz" → { number: "01" }
   */
  bookNameTemplates: z.array(z.string().min(1)).default([]),
  /**
   * 各元数据来源负责提供的字段（按声明顺序形成回退链，manual 与其他来源地位一致）
   * 未声明的来源不会被调用；仅在配置文件或本字段缺失时回退到 DEFAULT_PROVIDERS
   */
  providers: z.record(z.string(), fieldArraySchema).optional(),
})

/**
 * 默认字段拼装：
 * Manual → 标题/简介/作者/标签/连载状态；MADB → 标题/著者/出版日/ISBN；
 * BANGUMI → 简介；MangaBaka → 标签/连载状态
 */
export const DEFAULT_PROVIDERS = {
  manual: ['title', 'summary', 'authors', 'tags', 'status'],
  madb: ['title', 'authors', 'releaseDate', 'isbn'],
  bangumi: ['summary'],
  mangabaka: ['tags', 'status'],
}

function loadConfigFile () {
  let content
  try {
    content = readFileSync(`${rootPath}/${CONFIG_NAME}`, { encoding: 'utf8' })
  } catch (error) {
    if (error.code === 'ENOENT') {
      console.log(`未找到 '${CONFIG_NAME}'，使用默认配置`)
      return {}
    }
    throw error
  }

  try {
    return JSON.parse(content)
  } catch (error) {
    // 配置文件存在但格式非法时不静默回退默认值，避免用户声明的配置被忽略
    throw new Error(`'${CONFIG_NAME}' 不是合法的 JSON：${error.message}`)
  }
}

/**
 * 校验并补全一份原始配置
 * @param {object} raw 配置文件解析结果（文件缺失时为空对象）
 * @returns {object} 校验后的完整配置
 */
export function resolveConfig (raw) {
  const result = configSchema.safeParse(raw)

  if (!result.success) {
    const issues = result.error.issues
      .map(i => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n')
    throw new Error(`配置文件校验失败：\n${issues}`)
  }

  const config = result.data

  // providers：仅当配置文件或该字段缺失时使用默认拼装；一旦声明则完全按用户配置，
  // 未声明的来源不会被启用（不与默认值合并）
  config.providers = config.providers === undefined
    ? { ...DEFAULT_PROVIDERS }
    : config.providers

  return config
}

/**
 * 加载并校验配置文件
 * @returns {object} 校验后的完整配置
 */
export function loadConfig () {
  const config = resolveConfig(loadConfigFile())

  setLogLevel(config.logLevel)
  setupProxy(config.proxy)

  return config
}
