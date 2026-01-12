import { rgPath } from '@vscode/ripgrep'
import { spawn } from 'node:child_process'
import readline from 'node:readline'

/**
 * 使用 ripgrep 进行搜索并返回 Promise
 * @param {string} searchTerm 搜索词
 * @param {string} searchPath 搜索目录
 * @param {string[]} extraArgs 额外的 rg 参数
 */
export default function scraping (searchTerm, searchPath = '.', extraArgs = []) {
  return new Promise((resolve, reject) => {
    const args = ['--json', '--no-ignore', '--ignore-case', ...extraArgs, searchTerm, searchPath]
    const rg = spawn(rgPath, args)

    const results = []
    let errorOutput = ''

    /** 创建逐行读取接口，避免出现条目被截断导致条目丢失的情况 */
    const rl = readline.createInterface({
      input: rg.stdout,
      terminal: false
    })

    rl.on('line', (line) => {
      if (!line.trim()) return
      try {
        const parsed = JSON.parse(line)
        if (parsed.type === 'match') {
          results.push({
            file: parsed.data.path.text,
            line: parsed.data.line_number,
            column: parsed.data.submatches[0].start,
            text: parsed.data.lines.text.trim()
          })
        }
      } catch (e) {}
    })

    rg.stderr.on('data', (data) => {
      errorOutput += data.toString()
    })

    rg.on('close', (code) => {
      // 这里的 code 0 表示找到结果，1 表示未找到，均视为成功
      if (code === 0 || code === 1) {
        resolve(results)
      } else {
        reject(new Error(`ripgrep 退出，错误码: ${code}. 信息: ${errorOutput}`))
      }
    })

    rg.on('error', (err) => {
      reject(err)
    })
  })
}
