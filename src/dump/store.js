import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import config from '../config/index.js'
import { normalizeStr } from '../utils/normalizeStr.js'
import { createLogger } from '../utils/logger.js'

const log = createLogger('Store')

/**
 * dump 数据库共享封装（node:sqlite）
 *
 * 查表策略：贪婪化缩小候选 → 归一化精确匹配
 * 1. 将关键词归一化后按词段拆分，以 % 连接构成 LIKE 模式（贪婪查询），缩小候选集
 * 2. 候选行的全部名称变体与关键词做归一化精确相等比对，精确命中才算匹配
 */

export function dataPath (...segments) {
  const fullPath = join(config.dump?.dataDir ?? 'Data', ...segments)
  mkdirSync(fullPath.replace(/[\\/][^\\/]+$/, ''), { recursive: true })
  return fullPath
}

/** 打开（或创建）一个 SQLite 数据库连接 */
export function openDatabase (filePath) {
  if (filePath !== ':memory:') {
    mkdirSync(filePath.replace(/[\\/][^\\/]+$/, ''), { recursive: true })
  }
  return new DatabaseSync(filePath)
}

/**
 * 生成贪婪化 LIKE 模式：
 * 归一化关键词 → 按空白拆词 → 以 % 连接 → 首尾加 %
 * 例如 "銀河英雄伝説 外伝" → "%銀河英雄伝説%外伝%"
 */
export function greedyLikePattern (keyword) {
  const normalized = normalizeStr(keyword)
  if (normalized === '') return null
  const words = normalized.split(' ').filter(w => w !== '')
  if (words.length === 0) return null
  return `%${words.join('%')}%`
}

/** 归一化精确匹配 */
export function exactNormMatch (normVariants, keyword) {
  const normKeyword = normalizeStr(keyword)
  return normVariants.some(variant => variant === normKeyword)
}

/** 从 JSON-LD 语言标签数组中提取可读名称字符串（忽略 ja-hrkt 读音标注） */
export function extractNameCandidates (value) {
  if (value === null || value === undefined) return []
  const values = Array.isArray(value) ? value : [value]
  const result = []
  for (const item of values) {
    if (typeof item === 'string') {
      if (item.trim() !== '') result.push(item.trim())
    } else if (item && typeof item === 'object' && typeof item['@value'] === 'string') {
      // ja-hrkt（假名注音）不作为匹配与展示标题
      if (item['@language'] === 'ja-hrkt') continue
      if (item['@value'].trim() !== '') result.push(item['@value'].trim())
    }
  }
  return result
}

/**
 * 在变体表中执行「贪婪查询 → 精确匹配」
 * @param {DatabaseSync} db
 * @param {object} options
 *   table      变体表名（含 entity_id, norm 列）
 *   kindColumn 类别过滤列名（可选，如 kind）
 *   kindValue  类别值
 *   keyword    关键词
 * @returns {string[]} 精确命中的 entity_id 列表（保持查询顺序去重）
 */
export function matchEntities (db, { table, kindColumn = null, kindValue = null, keyword }) {
  const pattern = greedyLikePattern(keyword)
  if (pattern === null) return []

  const whereKind = kindColumn ? `WHERE norm LIKE ? AND ${kindColumn} = ?` : 'WHERE norm LIKE ?'
  const params = kindColumn ? [pattern, kindValue] : [pattern]

  const rows = db.prepare(`SELECT entity_id, norm FROM ${table} ${whereKind}`).all(...params)
  const normKeyword = normalizeStr(keyword)

  const matched = new Set()
  for (const row of rows) {
    if (row.norm === normKeyword) {
      matched.add(row.entity_id)
    }
  }
  return [...matched]
}
