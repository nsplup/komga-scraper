import { parseArgs } from 'node:util'

/**
 * 命令行选项定义
 * 带 multiple 的选项通过重复 flag 传递多个值，例如：--force "A" --force "B"
 * 裸 flag（如 --force、--update）合法，表示未指定具体目标
 */
export const CLI_OPTIONS = {
  update: { type: 'string', multiple: true },
  list: { type: 'string', multiple: true },
  partial: { type: 'boolean' },
  force: { type: 'string', multiple: true },
  reset: { type: 'string', multiple: true },
  'force-update': { type: 'string', multiple: true },
  help: { type: 'boolean', short: 'h' },
}

/** 可带多个值的选项（裸出现表示「全部」） */
const MULTI_VALUE_OPTIONS = ['update', 'list', 'force', 'reset', 'force-update']

/** 参数错误：调用方捕获后打印提示与用法并退出 */
export class CliArgsError extends Error {
  constructor (message) {
    super(message)
    this.name = 'CliArgsError'
  }
}

/** 是否为选项 token（裸 flag 后紧跟选项时，该 flag 不带值） */
function isOptionToken (token) {
  return token.startsWith('-')
}

/**
 * 解析命令行参数
 * @param {string[]} [argv]
 * @returns {{
 *   help: boolean,
 *   partial: boolean,
 *   update: string[]|null,
 *   list: string[]|null,
 *   force: string[]|null,
 *   reset: string[]|null,
 *   forceUpdate: string[]|null,
 * }}
 * 列表字段为 null 表示未指定该 flag；[] 表示指定了但未带参数
 */
export function parseCliArgs (argv = process.argv.slice(2)) {
  /**
   * 预扫描：裸出现的多值选项（如 --force 后紧跟另一个选项或位于末尾）
   * 会被 parseArgs 视为缺少参数，因此先剔除并单独记录
   */
  const bare = new Set()
  const normalized = []
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token.startsWith('--') && MULTI_VALUE_OPTIONS.includes(token.slice(2))) {
      const next = argv[i + 1]
      if (next === undefined || isOptionToken(next)) {
        bare.add(token.slice(2))
        continue
      }
    }
    normalized.push(token)
  }

  let parsed
  try {
    parsed = parseArgs({
      args: normalized,
      options: CLI_OPTIONS,
      strict: true,
      allowPositionals: false,
    })
  } catch (error) {
    if (error.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') {
      throw new CliArgsError(`未知选项（${error.message.replace('Unknown option ', '')}）`)
    }
    if (error.code === 'ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL') {
      throw new CliArgsError(
        '不接受位置参数（多个值请重复 flag，如 --force "A" --force "B"）',
      )
    }
    throw error
  }

  /** 收集某选项的值：裸出现且无具体值时返回 [] */
  const collect = name => {
    if (parsed.values[name] === undefined) {
      return bare.has(name) ? [] : null
    }
    return parsed.values[name]
  }

  return {
    help: parsed.values.help === true,
    partial: parsed.values.partial === true,
    update: collect('update'),
    list: collect('list'),
    force: collect('force'),
    reset: collect('reset'),
    forceUpdate: collect('force-update'),
  }
}
