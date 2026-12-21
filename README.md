# komga-scraper

为 [Komga](https://komga.org/) 漫画库刮削并拼装元数据的命令行工具。

基于本地 dump 数据库（Manual / Bangumi / MADB / MangaBaka）为书籍拼装元数据并写回 Komga，全程离线查表，无在线 API 依赖。

## 特性

- **多来源字段回退链**：每个元数据字段（标题、简介、作者、出版日、ISBN、标签、卷号……）沿配置声明顺序向各来源索要，首个实际返回非空值的来源生效；走完回退链仍为空则输出警告并将该书标记为「部分完成」
- **dump 数据源**：Bangumi Archive / MADB dataset / MangaBaka v2 全部转换为本地 SQLite（Node 内置 `node:sqlite`，零额外原生依赖）
- **update 机制**：每个 dump 来源暴露更新接口（校验 sha256 / 版本比对），`--update` 手动更新，自动更新间隔可配置（默认 7 天，可关闭）
- **查表策略**：关键词贪婪化（归一化分词 `%` 连接）缩小候选，再按归一化精确匹配判定；全部语言别名/变体参与匹配，不受标点、特殊字符、子标题影响
- **TOKEN 扫描器解析器**：基于模板的卷号/标题解析（数字占位符统一为 `%{number}`，如 `Vol.%{number}` → `Vol.01.cbz` 得到 `{ number: "01" }`；`%{number} %{subtitle}` → `00007 父の教え.cbz` 这类章节号），拆解「标题 + 卷标 + 子标题」混杂值；卷号不合法时 `number`/`numberSort` 置 0
- **系列连载状态**：从 MangaBaka 取连载状态映射为 Komga 系列状态（releasing→ONGOING / completed→ENDED / hiatus→HIATUS / cancelled→ABANDONED）写回
- **作者名扫描处理**：剥离 `[著]左藤真通`、`[カバーデザイン]吉村勲`、`[キャラクター原案]jimmy` 这类角色前缀，`池澤真, 津留崎優` 逗号多人拆分；角色拉平为 WRITER 后按空白归一去重（合并「坂野 杏梨」/「坂野杏梨」空格变体）
- **刮削状态机**：PENDING / RUNNING / COMPLETED / PARTIAL / FAILED，支持队列查看与定向重刮

## 环境要求

- Node.js >= 22.5（内置 `node:sqlite`）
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

## 配置说明（config.json）

```jsonc
{
  "baseURL": "http://127.0.0.1:25600",
  "apiKey": "",
  "proxy": "",               // HTTP 代理（优先于环境变量 HTTP_PROXY/HTTPS_PROXY）
  "logLevel": "info",
  "request": { "timeout": 20000, "retries": 2 },
  "dump": {
    "updateIntervalDays": 7,  // 自动更新间隔（天），0 = 关闭自动更新
    "dataDir": "Data"         // dump 与状态库的存放目录
  },
  "bookNameTemplates": ["Vol.%{number}", "%{number} %{subtitle}"],
  "providers": {
    "manual":   ["title", "summary", "authors", "releaseDate", "isbn", "tags"],
    "madb":     ["title", "number", "authors", "releaseDate", "isbn"],
    "bangumi":  ["summary"],
    "mangabaka": ["tags", "status"]
  }
}
```

### providers：字段回退链

`providers` 是一个有序映射：**键为来源名**（`manual` / `bangumi` / `madb` / `mangabaka`），**值为该来源负责提供的字段数组**。

- 可用字段：`title`（标题）、`summary`（简介）、`authors`（作者）、`releaseDate`（出版日）、`isbn`、`tags`（标签）、`links`（外部链接）、`number`（卷号）、`numberSort`
- **回退链拼装规则**：
  1. 先统计整个回退链中所有来源声明的字段集合（必需字段）
  2. 沿回退链依次查表；某来源声明的字段若已全部由上游来源实际提供，则跳过该来源
  3. 对每卷的每个必需字段：沿回退链向声明了该字段的来源索要，**首个实际返回非空值的来源生效**——在该来源处停下，不再向下游来源索要该字段
  4. 某字段沿回退链走完仍为空时**输出警告**，该书记为 PARTIAL（每卷每字段仅告警一次；`number` / `numberSort` 除外——它们始终由解析器从书籍名卷号兜底）
- **未声明的来源不会被查表**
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
| PENDING | 待处理（新发现书籍） | 增量刮削时处理 |
| RUNNING | 刮削中 | — |
| COMPLETED | 完成（所有声明字段获取成功） | — |
| PARTIAL | 部分完成（存在缺失字段警告） | 仅 `--partial` 或 `--force` 时重刮 |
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
├── config.example.json      # 用户配置模板（自 config.json 复制）
├── Manual/                  # 手动维护的 ComicRack XML
├── Data/                    # 运行时生成（不入库）：dump SQLite + state.db 状态库
├── src/
│   ├── config/              # 配置加载与 zod 校验
│   ├── komga/               # Komga API 客户端（扫描库 / 取书籍 / 写元数据）
│   ├── dump/                # dump 下载/转换/查表（store 共享封装 + registry 更新编排）
│   ├── providers/           # manual provider 与回退链拼装编排
│   ├── parser/              # TOKEN 扫描器与卷号解析器
│   ├── metadata/            # Komga 元数据 Schema / 作者扫描 / 去重
│   ├── state/               # 刮削状态库（状态机 / 队列）
│   └── utils/               # 原生 HTTP（代理支持）/ 日志 / 归一化 / 流式 JSON
└── test/                    # 单元测试（node:test）
```

## 许可

见 `LICENSE`。各 dump 数据许可：Bangumi（见 Archive 仓库）、MADB（自由二次利用，需注明出处）、MangaBaka（CC BY-NC-SA 4.0，见 dump 内 legal 文件）。
