import { readFileSync } from 'node:fs'
import { z } from 'zod'
import rootPath from '../utils/paths.js'
import { setupProxy } from '../utils/http.js'
import { setLogLevel } from '../utils/logger.js'

const CONFIG_NAME = 'config.json'

/** 可声明来源的字段集合（对应 Komga 书籍元数据字段） */
/** 可声明来源的字段集合（对应 Komga 书籍/系列元数据字段） */
export const FIELD_NAMES = [
  'title', 'summary', 'authors', 'releaseDate', 'isbn', 'tags', 'links',
  'number', 'numberSort', 'status',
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
  }).default({}),
  /** dump 数据更新 */
  dump: z.object({
    /** 自动更新间隔（天）；0 表示关闭自动更新，--update 仍可手动触发 */
    updateIntervalDays: z.number().int().min(0).max(365).default(7),
    /** dump 自动更新后自动重试 PARTIAL 队列 */
    autoRetryPartialAfterUpdate: z.boolean().default(true),
    /** dump 与状态数据的存放目录（相对项目根） */
    dataDir: z.string().default('Data'),
  }).default({}),
  /**
   * Komga 书籍文件名/章节名的卷号提取模板（按序尝试）
   * 语法：固定文本 + %{token}，数字 token：volume/vol/number/num/chapter
   * 示例："Vol.%{volume}" 匹配 "Vol.01.cbz" → { volume: "01" }
   */
  bookNameTemplates: z.array(z.string().min(1)).default([]),
  /**
   * 各元数据来源负责提供的字段（按声明顺序形成回退链，manual 与其他来源地位一致）
   * 未声明的来源不会被调用
   */
  providers: z.record(z.string(), fieldArraySchema).default({}),
})

/**
 * 默认字段拼装：
 * MADB → 标题/卷号/著者/出版日/ISBN；BANGUMI → 简介；MangaBaka → TAGS
 */
export const DEFAULT_PROVIDERS = {
  manual: ['title', 'summary', 'authors', 'releaseDate', 'isbn', 'tags', 'status'],
  madb: ['title', 'number', 'authors', 'releaseDate', 'isbn'],
  bangumi: ['summary'],
  mangabaka: ['tags', 'status'],
}

function loadConfigFile () {
  try {
    const content = readFileSync(`${rootPath}/${CONFIG_NAME}`, { encoding: 'utf8' })
    return JSON.parse(content)
  } catch {
    console.log(`加载 '${CONFIG_NAME}' 文件失败（不存在或格式非法），使用默认配置`)
    return {}
  }
}

/**
 * 加载并校验配置文件
 * @returns {object} 校验后的完整配置
 */
export function loadConfig () {
  const raw = loadConfigFile()
  const result = configSchema.safeParse(raw)

  if (!result.success) {
    const issues = result.error.issues
      .map(i => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n')
    throw new Error(`配置文件校验失败：\n${issues}`)
  }

  const config = result.data

  // providers 未在配置中出现时使用默认拼装；出现时合并默认值（用户显式声明优先）
  config.providers = { ...DEFAULT_PROVIDERS, ...config.providers }

  setLogLevel(config.logLevel)
  setupProxy(config.proxy)

  return config
}
