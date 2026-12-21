# komga-scraper

为 [Komga](https://komga.org/) 漫画库刮削并拼装元数据的命令行工具。

基于本地 dump 数据库（Manual / Bangumi / MADB / MangaBaka）为书籍拼装元数据并写回 Komga，全程离线查表，无在线 API 依赖。

## 特性

- **多来源字段回退链**：每个元数据字段（标题、简介、作者、出版日、ISBN、标签、链接、连载状态）沿配置声明顺序向各来源索要，首个实际返回非空值的来源生效；走完回退链仍为空则输出警告并将该书标记为「部分完成」
- **dump 数据源**：Bangumi Archive / MADB dataset / MangaBaka v2 全部转换为本地 SQLite（Node 内置 `node:sqlite`，零额外原生依赖）
- **update 机制**：每个 dump 来源暴露更新接口（校验 sha256 / 版本比对），`--update` 手动更新，自动更新间隔可配置（默认 7 天，可关闭）
- **查表策略**：关键词贪婪化（归一化分词 `%` 连接）缩小候选，再按归一化精确匹配判定；全部语言别名/变体参与匹配，不受标点、特殊字符、子标题影响
- **TOKEN 扫描器解析器**：基于模板的卷号/标题解析（数字占位符统一为 `%{number}`，如 `Vol.%{number}` → `Vol.01.cbz` 得到 `{ number: "01" }`；`%{number} %{subtitle}` → `00007 父の教え.cbz` 这类章节号），拆解「标题 + 卷标 + 子标题」混杂值；卷号不合法时 `number`/`numberSort` 置 0
- **系列连载状态**：从 Manual（ComicInfo 的 `PublishingStatusTachiyomi`）或 MangaBaka 取连载状态映射为 Komga 系列状态（releasing/ongoing→ONGOING / completed/finished/ended→ENDED / hiatus→HIATUS / cancelled/discontinued→ABANDONED）写回
- **作者名扫描处理**：剥离 `[著]左藤真通`、`[キャラクター原案]jimmy` 这类角色前缀，`池澤真, 津留崎優` 逗号多人拆分；`[カバーデザイン]吉村勲` 这类非作者角色（翻译、编辑、封面设计等）整条丢弃；角色拉平为 WRITER 后按空白归一去重（合并「坂野 杏梨」/「坂野杏梨」空格变体，输出统一为小写规范形）
- **刮削状态机**：PENDING / COMPLETED / PARTIAL / FAILED，支持队列查看与定向重刮

## 环境要求

- Node.js >= 22.13（内置 `node:sqlite` 自该版本起无需 `--experimental-sqlite` 标志）
- 一台可访问的 Komga 服务器及 API Key

## 快速开始

```bash
npm install
cp config.example.json config.json
# 编辑 config.json 填入 baseURL 与 apiKey

npm start -- --update        # 首次运行：下载并转换全部 dump（约 2GB 磁盘空间）
npm start                    # 增量刮削
npm start -- --list          # 查看刮削队列
npm start -- --partial       # 重刮部分完成队列
npm start -- --force         # 重刮全部
npm start -- --force "銀河英雄伝説" "ドラえもん"   # 只重刮指定系列
npm start -- --reset         # 一键重置全部书籍元数据（Komga 各字段清空解锁），书籍回到 PENDING 队列
npm start -- --reset "銀河英雄伝説"   # 只重置指定系列（书籍回到 PENDING 队列，下次刮削自动重刮）
npm start -- --update madb bangumi   # 只更新指定来源的 dump（版本一致时跳过）
npm start -- --force-update mangabaka  # 强制更新：忽略版本比对与本地 zip 复用，从头下载到转换
```

- **全局独占锁**：运行期间持有 `.instance.lock`（内容为持有者 PID），已有实例运行时新实例拒绝启动；锁在进程退出时清理，非正常退出残留的锁会因持有 PID 死亡被下一次启动自动接管
- **日志**：级别由 `config.json` 的 `logLevel` 控制，`debug` 级别会打印 HTTP 响应报文等诊断信息
- **环境变量**：`HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` 决定代理（`config.json` 的 `proxy` 优先）；`HTTP_DOWNLOAD_BODY_TIMEOUT` 调整 dump 下载的不活跃超时（毫秒，默认 60000）

## 配置说明（config.json）

```jsonc
{
  "baseURL": "http://127.0.0.1:25600",
  "apiKey": "",
  "proxy": "",               // HTTP 代理（优先于环境变量 HTTP_PROXY/HTTPS_PROXY）
  "logLevel": "info",        // debug | info | warn | error
  "request": { "timeout": 20000, "retries": 2 },
  "dump": {
    "updateIntervalDays": 7,               // 自动更新间隔（天），0 = 关闭自动更新
    "autoRetryPartialAfterUpdate": true,   // dump 自动更新后自动重试 PARTIAL 队列
    "dataDir": "Data"                      // dump 与状态库的存放目录（相对路径以项目根为基准）
  },
  "bookNameTemplates": ["Vol.%{number}", "%{number} %{subtitle}"],
  "providers": {
    "manual":   ["title", "summary", "authors", "tags", "status"],
    "madb":     ["title", "authors", "releaseDate", "isbn"],
    "bangumi":  ["summary"],
    "mangabaka": ["tags", "status"]
  }
}
```

### providers：字段回退链

`providers` 是一个有序映射：**键为来源名**（`manual` / `bangumi` / `madb` / `mangabaka`），**值为该来源负责提供的字段数组**。

- 可用字段：`title`（标题）、`summary`（简介）、`authors`（作者）、`releaseDate`（出版日）、`isbn`、`tags`（标签）、`links`（外部链接）、`status`（系列连载状态，仅系列级）
- 卷号 `number` / `numberSort` **不由来源提供**，始终以书籍名解析结果为准（解析不到时置 0）
- `manual` 来源只提供 `title` / `summary` / `authors` / `tags` / `status`；为其声明 `releaseDate` 或 `isbn` 不会生效，会沿回退链向下游来源索要
- 未在配置中出现的来源使用上表默认声明；声明的来源若没有任何字段需要（已由上游提供）则不会被查询
- 未知的来源名或字段名会被忽略并输出警告
- **回退链拼装规则**：
  1. 先统计整个回退链中所有来源声明的字段集合（必需字段）
  2. 沿回退链依次查表；某来源声明的字段若已全部由上游来源实际提供，则跳过该来源
  3. 对每卷的每个必需字段：沿回退链向声明了该字段的来源索要，**首个实际返回非空值的来源生效**——在该来源处停下，不再向下游来源索要该字段
  4. 某字段沿回退链走完仍为空时**输出警告**，该书记为 PARTIAL（每卷每字段仅告警一次；`status` 为系列级字段，不计入书籍缺失）
- manual 与其他来源地位一致，按声明顺序决定优先级，命中后返回系列级数据

## 数据来源与更新

| 来源 | dump | 说明 |
|---|---|---|
| Manual | `Manual/<系列名>.xml` | ComicRack XML，文件名精确匹配 + 归一化名兜底 |
| Bangumi | `bangumi/Archive` subject.jsonlines（sha256 校验） | 仅保留书籍条目（type=1）并预解析 infobox 后入库；name / name_cn / 系列名三路匹配 |
| MADB | `mediaarts-db/dataset` Releases（cm101 単行本 + cm104 シリーズ） | JSON-LD 流式解析转 SQLite；新旧两代字段名兼容，别名入库 |
| MangaBaka | `api.mangabaka.org/v2/database` manifest（sha256 校验） | dump 内含现成 series.sqlite，直接使用；全部语言标题参与精确匹配；标签限定 Genres 类型 |

- `--update`：不带参数更新**配置中声明了的**全部 dump 来源；带参数只更新指定来源
- 自动更新：刮削启动前检查各来源最后更新时间，超过 `updateIntervalDays` 自动更新（设 0 关闭）

## 刮削状态与队列

| 状态 | 含义 | 后续处理 |
|---|---|---|
| PENDING | 待处理（新发现书籍 / `--reset` 重置后） | 增量刮削时处理 |
| COMPLETED | 完成（所有声明字段获取成功） | — |
| PARTIAL | 部分完成（存在缺失字段警告，或全部来源未命中） | 仅 `--partial` / `--force` 或 dump 自动更新后重刮 |
| FAILED | 失败（写元数据失败/异常） | **每次刮削自动重试** |

- `--list` / `--list failed partial ...`：列出队列（不带动作为全部）
- `--partial`：重刮部分完成队列
- `--force`：不带参数重刮全部；带系列名参数只重刮指定系列（归一化精确匹配，不做模糊包含）
- `--reset [系列名...]`：重置书籍元数据（Komga 各字段清空并解锁）与系列连载状态；书籍全部回到 PENDING 队列，下次刮削自动重刮；无参数时同时把增量时间归零
- `--force-update [来源...]`：强制更新 dump，忽略版本比对与本地 zip 复用，从头下载到转换

## 目录结构

```
komga-scraper/
├── main.js                  # 入口：参数解析 / 队列选择 / 刮削主循环
├── config.example.json      # 用户配置模板（复制为 config.json）
├── Manual/                  # 手动维护的 ComicRack XML
├── Data/                    # 运行时生成（不入库）：dump SQLite + dumps.db 更新记录 + state.db 状态库
├── src/
│   ├── config/              # 配置加载与 zod 校验
│   ├── komga/               # Komga API 客户端（扫描库 / 取书籍 / 写书籍与系列元数据）
│   ├── dump/                # dump 下载/转换/查表（store 共享封装 + registry 更新编排）
│   ├── providers/           # manual provider 与回退链拼装编排
│   ├── parser/              # TOKEN 扫描器与卷号解析器
│   ├── metadata/            # Komga 元数据 Schema / 作者扫描 / 去重
│   ├── state/               # 刮削状态库（状态机 / 队列）
│   └── utils/               # HTTP（代理/重试/断点续传）/ 日志 / 归一化 / 流式 JSON / 实例锁
└── test/                    # 单元测试（node:test，`npm test`）
```

## 开发与测试

```bash
npm test          # 运行全部单元测试（node:test）
```

测试不依赖网络与真实 Komga：dump 转换/查表用临时目录中的最小 SQLite 样本，Komga 与 HTTP 客户端用本地回环服务模拟。`manual.js` 与配置加载依赖项目根目录的真实文件（`Manual/`、`config.json`），未纳入单元测试。

## 变更说明

- `providers` 不再接受 `number` / `numberSort`：卷号始终以书籍名解析为准；旧配置中含这两个字段的声明会导致配置校验失败，请删除
- `manual` 默认不再声明 `releaseDate` / `isbn`（该来源从未提供这两个字段）
- Bangumi dump 的 `infobox` 改为按 JSON 解析，作者与 ISBN 开始真正入库；已有 Bangumi 数据库需执行 `--force-update bangumi` 重新转换
- 最低 Node.js 版本调整为 22.13

## 许可

见 `LICENSE`。各 dump 数据许可：Bangumi（见 Archive 仓库）、MADB（自由二次利用，需注明出处）、MangaBaka（CC BY-NC-SA 4.0，见 dump 内 legal 文件）。
