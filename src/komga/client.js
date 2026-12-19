import config from '../config/index.js'
import { requestJSON } from '../utils/http.js'

/**
 * Komga API 请求基础封装
 * 认证方式：X-API-Key
 */
const { baseURL, apiKey, request } = config

export function komgaHeaders (extra = {}) {
  const headers = {
    Accept: 'application/json',
    ...extra,
  }
  // 仅在 apiKey 有效时才附加，避免发出 "X-API-Key: undefined"
  if (apiKey) {
    headers['X-API-Key'] = apiKey
  }
  return headers
}

export function komgaURL (path, query = '') {
  const base = baseURL.replace(/\/$/, '')
  return `${base}${path}${query}`
}

export function komgaRequestJSON (path, options = {}, query = '') {
  const mergedOptions = {
    ...options,
    headers: komgaHeaders(options.headers),
  }

  return requestJSON(komgaURL(path, query), mergedOptions, {
    timeout: request.timeout,
    retries: request.retries,
  })
}
