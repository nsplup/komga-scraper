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
export async function scanLibrary (options) {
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

  // 辅助函数：触发扫描接口
  const triggerScan = async () => {
    const cleanBaseUrl = baseURL.replace(/\/$/, '');

    if (libraryId) {
      // 传入了 libraryId，只扫描指定的库
      const scanUrl = `${cleanBaseUrl}/api/v1/libraries/${libraryId}/scan?deep=${deep}`;
      const response = await fetch(scanUrl, { method: 'POST', headers: requestHeaders });
      if (!response.ok) {
        throw new Error(`请求扫描库 ${libraryId} 失败: ${response.status} ${response.statusText}`);
      }
      console.log(`正在扫描库文件 (${libraryId}) ...`);
    } else {
      // 未传入 libraryId，先获取所有库列表，再依次触发扫描
      const librariesUrl = `${cleanBaseUrl}/api/v1/libraries`;
      const response = await fetch(librariesUrl, { method: 'GET', headers: requestHeaders });
      
      if (!response.ok) {
        throw new Error(`获取库列表失败: ${response.status} ${response.statusText}`);
      }

      const libraries = await response.json();

      // 遍历所有库并发起扫描请求
      for (const lib of libraries) {
        const scanUrl = `${cleanBaseUrl}/api/v1/libraries/${lib.id}/scan?deep=${deep}`;
        const scanRes = await fetch(scanUrl, { method: 'POST', headers: requestHeaders });
        if (!scanRes.ok) {
          throw new Error(`请求扫描库 ${lib.id} 失败: ${scanRes.status} ${scanRes.statusText}`);
        }
        console.log(`正在扫描库文件 (${lib.id}) ...`);
      }
    }
  };

  // 1. 建立 SSE 连接并返回管理对象
  const urlObj = new URL(`${baseURL.replace(/\/$/, '')}/sse/v1/events`);
  const client = urlObj.protocol === 'https:' ? https : http;

  let sseReq = null;
  let scanTriggered = false;

  const waitForCompletion = new Promise((resolve, reject) => {
    sseReq = client.get(urlObj, { headers }, (res) => {
      if (res.statusCode !== 200) {
        reject(new Error(`SSE 连接建立失败，状态码: ${res.statusCode}`));
        return;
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
              // 必须在 triggerScan 触发完成后，才响应 count === 0
              if (scanTriggered && parsed.count === 0) {
                console.log('所有扫描任务已结束');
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

  await new Promise((r) => setTimeout(r, 100));

  try {
    await triggerScan();
    scanTriggered = true;

    await waitForCompletion;
  } catch (err) {
    if (sseReq) sseReq.destroy();
    throw err;
  }
}