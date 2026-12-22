import { CLI_OPTIONS } from './args.js'

/** 参数错误时的简短提示 */
export const HELP_HINT = "运行 'node main.js --help' 查看用法"

/** 各选项的帮助说明 */
const OPTION_HELP = {
  'update': '更新 dump 数据源；可重复指定来源（如 --update madb --update bangumi），不带参数时更新配置中声明了的全部来源',
  'force-update': '强制更新 dump（忽略版本比对与本地 zip 复用，从头下载到转换）；来源参数用法同 --update',
  'reset': '重置书籍元数据（Komga 各字段清空解锁）并回到 PENDING 队列；可重复指定系列名，不带参数时重置全部书籍',
  'list': '列出刮削队列；可重复指定状态（pending/completed/partial/failed），不带参数时列出全部状态',
  'force': '重新刮削；可重复指定系列名（归一化精确匹配），不带参数时重刮全部书籍',
  'partial': '本次刮削额外处理 PARTIAL 队列',
  'help': '显示本帮助信息',
}

const USAGE = `komga-scraper — 为 Komga 漫画库刮削并拼装元数据

用法：
  npm start -- [选项]

选项：
  --update [来源...]        ${OPTION_HELP.update}
  --force-update [来源...]  ${OPTION_HELP['force-update']}
  --reset [系列名...]       ${OPTION_HELP.reset}
  --list [状态...]          ${OPTION_HELP.list}
  --force [系列名...]       ${OPTION_HELP.force}
  --partial                 ${OPTION_HELP.partial}
  -h, --help                ${OPTION_HELP.help}

示例：
  npm start -- --update                       # 更新配置中声明了的全部 dump
  npm start -- --update madb --update bangumi # 只更新指定来源
  npm start -- --reset                        # 重置全部书籍元数据
  npm start -- --reset "銀河英雄伝説"           # 只重置指定系列
  npm start -- --force "銀河英雄伝説" --force "ドラえもん"   # 只重刮指定系列

说明：
  - 多值选项需重复书写 flag（--force "A" --force "B"），不支持 --force "A" "B" 形式
  - --reset 与 --force 同时指定时 --reset 优先，--force 本次被忽略
  - 运行期间持有全局独占锁，已有实例运行时拒绝启动
`

/**
 * 打印帮助信息
 * @param {(text: string) => void} [write]
 */
export function printHelp (write = console.log) {
  write(USAGE.trimEnd())
}

/** 供外部读取的完整选项名列表（用于参数校验等） */
export const HELP_OPTION_NAMES = Object.keys(CLI_OPTIONS)
