import config from '../config/index.js'
import { FIELD_NAMES } from '../config/loadConfig.js'
import { createLogger } from '../utils/logger.js'

import searchManual from './manual.js'
import { search as searchBangumi, update as updateBangumi } from '../dump/bangumi.js'
import { search as searchMADB, update as updateMADB } from '../dump/madb.js'
import { search as searchMangaBaka, update as updateMangaBaka } from '../dump/mangabaka.js'

const log = createLogger('Compose')

/** Provider 注册表（manual 与 dump 来源地位一致，优先级由配置声明顺序决定） */
const REGISTRY = {
  manual: { search: searchManual },
  bangumi: { search: searchBangumi, update: updateBangumi },
  madb: { search: searchMADB, update: updateMADB },
  mangabaka: { search: searchMangaBaka, update: updateMangaBaka },
}

/**
 * 解析配置中的 provider 字段声明
 * - 顺序严格遵循 config.providers 中键的声明顺序（manual 不再特殊置前）
 * - 字段名不在 FIELD_NAMES 中的声明会被忽略并告警
 */
export function resolveProviderChain (registry = REGISTRY) {
  const chain = []
  for (const name of Object.keys(config.providers)) {
    const provider = registry[name]
    if (!provider) {
      log.warn(`未知的元数据来源: '${name}'（已忽略）`)
      continue
    }

    const declared = config.providers[name] ?? []
    const fields = declared.filter(field => {
      if (FIELD_NAMES.includes(field)) return true
      log.warn(`来源 '${name}' 声明了未知字段 '${field}'（已忽略）`)
      return false
    })

    chain.push({ name, search: provider.search, update: provider.update, fields })
  }

  return chain
}

/** 需要执行更新且配置中声明了的来源 */
export function resolveUpdatable (registry = REGISTRY) {
  return resolveProviderChain(registry)
    .filter(provider => typeof provider.update === 'function')
    .map(provider => ({ name: provider.name, update: provider.update }))
}

/** 内容字段：走完回退链仍为空时记为 PARTIAL 并告警；number/numberSort 由解析器兜底，不参与 */
const WARNING_FIELDS = ['title', 'summary', 'authors', 'releaseDate', 'isbn', 'tags', 'links']

function nonEmpty (value) {
  if (value === null || value === undefined) return false
  if (typeof value === 'string') return value.trim() !== ''
  if (Array.isArray(value)) return value.length > 0
  return true
}

/** 检查某来源结果中是否实际提供了字段（任意卷条目或系列级） */
function resultProvides (result, field) {
  if (result.series && nonEmpty(result.series[field])) return true
  for (const entry of result.volumes.values()) {
    if (entry && nonEmpty(entry[field])) return true
  }
  return false
}

/**
 * 按回退链拼装一个系列的元数据
 *
 * 拼装规则：
 * 1. 先统计整个回退链中所有来源声明的字段集合（必需字段）
 * 2. 沿回退链依次查询各来源；某来源声明的字段若已全部由上游来源实际提供，
 *    则跳过该来源（不发起请求）；来源查询失败不影响后续来源
 * 3. 对每个卷的每个必需字段：沿回退链向声明了该字段的来源索要，
 *    首个实际返回非空值的来源生效——在该来源处停下，不再向下游来源索要该字段
 * 4. 某字段沿回退链走完仍为空时输出警告并记入该卷的 missingFields
 *    （书籍将被标记为 PARTIAL；number/numberSort 除外，由解析器从卷号兜底）
 *
 * @param {string} keyword Komga 系列名
 * @param {object} [ctx] 传给 provider 的上下文（默认使用全局配置）
 * @param {object} [registry] Provider 注册表（测试时可注入假来源）
 * @returns {Promise<{neededFields: string[], getVolume: Function}|null>}
 *          null 表示回退链上所有来源均未命中
 */
export async function composeSeries (keyword, ctx, registry = REGISTRY) {
  const context = ctx ?? { request: config.request }
  const chain = resolveProviderChain(registry)

  // 1. 统计整个回退链中声明的所有字段
  const neededFields = [...new Set(chain.flatMap(provider => provider.fields))]
  if (neededFields.length === 0) {
    return null
  }

  const globallyProvided = new Set()
  const chainResults = [] // [{ name, fields, result }]
  let anyHit = false

  // 2. 沿回退链依次查询
  for (const provider of chain) {
    const pending = provider.fields.filter(field => !globallyProvided.has(field))
    if (pending.length === 0) {
      log.debug(`跳过来源 '${provider.name}'（其声明的字段均已由上游提供）`)
      continue
    }

    let result = null
    try {
      result = await provider.search(keyword, context)
    } catch (error) {
      log.warn(`来源 '${provider.name}' 查询异常: ${error.message}`)
      continue
    }
    if (!result) continue

    anyHit = true
    chainResults.push({ name: provider.name, fields: provider.fields, result })

    for (const field of pending) {
      if (resultProvides(result, field)) {
        globallyProvided.add(field)
      }
    }
  }

  if (!anyHit) {
    return null
  }

  const cache = new Map()
  const warned = new Set()

  /**
   * 拼装某一卷的字段：逐字段沿回退链索要
   * @param {string} volKey 卷号（数值化字符串）
   * @returns {{fields: object, missingFields: string[]}}
   */
  function assembleVolume (volKey) {
    const fields = {}

    for (const field of neededFields) {
      for (const { fields: declared, result } of chainResults) {
        if (!declared.includes(field)) continue

        const perVolume = result.volumes.get(volKey) ?? null
        const value = [perVolume?.[field], result.series?.[field]].find(nonEmpty)

        // 首个实际提供该字段的来源生效，停止向下游索要
        if (value !== undefined) {
          fields[field] = value
          break
        }
      }

      // 回退链走完仍为空 → 警告 + 记入缺失清单
      if (fields[field] === undefined && WARNING_FIELDS.includes(field)) {
        const warnKey = `${volKey}\u0000${field}`
        if (!warned.has(warnKey)) {
          warned.add(warnKey)
          log.warn(`字段 '${field}' 在回退链中无人提供: '${keyword}' (卷 ${volKey})`)
        }
      }
    }

    const missingFields = neededFields.filter(
      field => fields[field] === undefined && WARNING_FIELDS.includes(field)
    )
    return { fields, missingFields }
  }

  /**
   * 拼装系列级字段：逐字段沿回退链取各来源的系列级数据
   * @returns {{fields: object, missingFields: string[]}}
   */
  function assembleSeries () {
    const fields = {}
    for (const field of neededFields) {
      for (const { fields: declared, result } of chainResults) {
        if (!declared.includes(field)) continue
        const value = result.series ? result.series[field] : undefined
        if (nonEmpty(value)) {
          fields[field] = value
          break
        }
      }
    }
    // 系列级字段缺失仅记录缺失清单（status 等不计入书籍 PARTIAL）
    const missingFields = neededFields.filter(field => fields[field] === undefined)
    return { fields, missingFields }
  }

  return {
    neededFields,
    /** 取系列级拼装结果（带缓存） */
    getSeries () {
      if (!cache.has('__series__')) {
        cache.set('__series__', assembleSeries())
      }
      return cache.get('__series__')
    },
    /** 取某一卷拼装结果（带缓存，缺失字段告警每卷每字段仅一次） */
    getVolume (volKey) {
      const key = String(volKey)
      if (!cache.has(key)) {
        cache.set(key, assembleVolume(key))
      }
      return cache.get(key)
    },
  }
}

/**
 * 取某一卷拼装完成的字段
 * @param {{getVolume: Function}|null} composed composeSeries 的结果
 * @param {string|number} volKey
 * @returns {{fields: object, missingFields: string[]}|null}
 */
export function pickVolumeFields (composed, volKey) {
  if (!composed) return null
  return composed.getVolume(volKey)
}

/**
 * 取系列级字段拼装结果（如 status 连载状态）
 * @param {{getSeries: Function}|null} composed
 * @returns {{fields: object, missingFields: string[]}|null}
 */
export function pickSeriesFields (composed) {
  if (!composed) return null
  return composed.getSeries()
}
