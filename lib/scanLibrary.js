import http from 'node:http';
import https from 'node:https';

import config from './getConf.js'

const { baseURL, apiKey } = config

/**
 * 触发 Komga 库扫描，并在扫描彻底完成后 Resolve
 * 
 * @param {Object} options 部署与认证配置
 * @param {string} [options.libraryId] 需要扫描的库 ID（不传则扫描所有库）
 * @param {string} [options.username] HTTP Basic 认证用户名
 * @param {string} [options.password] HTTP Basic 认证密码
 * @param {boolean} [options.deep=false] 是否开启深度扫描
 * @returns {Promise<void>}
 */
export function scanLibrary (options) {
  const {
    libraryId,
    username,
    password,
    deep = false,
  } = options;

  const headers = {
    'Accept': 'text/event-stream',
  };

  const requestHeaders = {
    'Content-Type': 'application/json',
  };

  if (apiKey) {
    headers['X-API-Key'] = apiKey;
    requestHeaders['X-API-Key'] = apiKey;
  } else if (username && password) {
    const authBuffer = Buffer.from(`${username}:${password}`).toString('base64');
    headers['Authorization'] = `Basic ${authBuffer}`;
    requestHeaders['Authorization'] = `Basic ${authBuffer}`;
  }

  return new Promise((resolve, reject) => {
    const urlObj = new URL(`${baseURL.replace(/\/$/, '')}/sse/v1/events`);
    const client = urlObj.protocol === 'https:' ? https : http;

    let sseReq = null;
    let scanTriggered = false;

    console.log('正在扫描库文件 ...')
    // 监听 SSE 事件流
    sseReq = client.get(urlObj, { headers }, (res) => {
      if (res.statusCode !== 200) {
        reject(new Error(`SSE 连接建立失败，状态码: ${res.statusCode}`));
        return;
      }

      // 建立连接后触发 API
      if (!scanTriggered) {
        scanTriggered = true;

        const endpoint = libraryId
          ? `/api/v1/libraries/${libraryId}/scan`
          : `/api/v1/libraries/scan`;

        const scanUrl = `${baseURL.replace(/\/$/, '')}${endpoint}?deep=${deep}`;

        fetch(scanUrl, { method: 'POST', headers: requestHeaders })
          .then((response) => {
            if (!response.ok) {
              sseReq.destroy();
              reject(new Error(`请求扫描失败: ${response.status} ${response.statusText}`));
            }
          })
          .catch((err) => {
            sseReq.destroy();
            reject(err);
          });
      }

      let buffer = '';

      res.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        const messages = buffer.split('\n\n');
        buffer = messages.pop();

        for (const message of messages) {
          let eventType = 'message';
          let data = '';

          const lines = message.split('\n');
          for (const line of lines) {
            if (line.startsWith('event:')) {
              eventType = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              data = line.slice(5).trim();
            }
          }

          if (eventType === 'TaskQueueStatus' && data) {
            try {
              const parsed = JSON.parse(data);
              if (scanTriggered && parsed.count === 0) {
                console.log('所有扫描任务已结束')
                sseReq.destroy();
                resolve();
              }
            } catch (err) {
              sseReq.destroy();
              reject(new Error(`解析 SSE 事件异常: ${err.message}`));
            }
          }
        }
      });

      res.on('end', () => {
        if (!scanTriggered) {
          reject(new Error('SSE 连接在扫描完成前意外中断'));
        }
      });
    });

    sseReq.on('error', (err) => {
      reject(new Error(`SSE 网络连接错误: ${err.message}`));
    });
  });
}