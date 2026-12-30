# ttFolio 技术文档

本文面向想了解内部实现或参与二次开发的读者，描述 v0.8.74 的架构、模块划分、数据流、脚本与发布流程。
日常使用与排障请看 [常见问题](faq.md)；「改某个功能该去哪个文件」请看 [代码地图](CODEMAP.md)。

## 1. 架构总览

ttFolio 是一个本地 monorepo，共三个 workspace 包 + 一个桌面外壳：

```text
ttfolio/
├─ packages/
│  ├─ shared/    共享契约：类型、zod schema、错误码、常量、媒体与 semver 工具（仅依赖 zod）
│  ├─ server/    Fastify 服务端：路由、核心能力、SQLite 访问、只读内容端口
│  └─ web/       React SPA：工作台、标签页、编辑器、媒体库、动态页等 21 个功能域
├─ electron/     桌面外壳：main.cjs（进程内启动服务端）、preload.cjs、embed-host.cjs（Win32 窗口寄宿）
├─ installer/     NSIS 自定义安装器与资产
├─ scripts/      开发、构建、打包、校验、迁移等 Node 脚本
├─ tests/e2e/    Playwright 端到端测试
├─ docs/         对外文档、架构图与截图
└─ .github/      CI、Issue / PR 模板、release.yml
```

依赖方向严格单向：`web → shared`、`server → shared`，`shared` 只依赖 zod，不依赖 server / web；`web` 与 `server` 之间不共享运行时代码，只通过 `shared` 中的类型与契约对齐。

### 两种运行形态

| 形态 | 启动方式 | 说明 |
| ---- | -------- | ---- |
| 浏览器 / 源码开发 | `npm run dev`（Vite 5173 + Fastify 7717） | 无桌面外壳，直接访问本地服务；窗口寄宿等桌面能力不可用 |
| 桌面版 | Electron 主进程 `electron/main.cjs` | 在主进程内启动服务端（不依赖系统 Node），加载前端产物，暴露原生对话框、终端、窗口寄宿与检查更新 |

```text
React SPA (packages/web)
   │  HTTP /api/*   SSE /api/events   只读内容端口 /raw /thumbs /arch
   ▼
Fastify (packages/server/src/app.ts)
   │  onRequest：token + Host/Origin 校验 → 可选 x-ttfolio-actor 进入 AsyncLocalStorage 身份上下文
   ├─ routes/   18 个文件（17 个业务域 + helpers）：zod 校验 → pathGuard → 业务 → 统一信封
   ├─ core/     34 个模块：fsx、pathGuard、git、trash、search、watcher、tasks、analyzer、sse …
   ├─ db/       repo/* 收口全部 SQL；migrations/*.sql 只增不改
   └─ static/   userContent.ts：独立只读端口，按项目能力票放行
   ▼
磁盘（真相） + %APPDATA%\ttFolio\library.db（索引与状态）
```

## 2. 运行形态、端口与鉴权

| 端口 | 默认值 | 用途 |
| ---- | ------ | ---- |
| 主服务 | `127.0.0.1:7717` | 全部 `/api/*` 读写接口、SSE、前端静态托管；桌面版若端口被占用会顺延寻找空闲端口 |
| 只读内容端口 | 主端口 `+100`（默认 `7817`） | `/raw` 项目文件原文（支持 Range）、`/thumbs` 缩略图、`/arch` 架构图页面；只读、零写入口 |

- 只监听回环地址；`Host` 头需匹配 `127.0.0.1:<port>` / `localhost:<port>` / `[::1]:<port>`，并校验 `Origin`。
- 主服务鉴权：`x-ttfolio-token`（首次启动生成并持久化在数据目录 `token` 文件）。
- 内容端口鉴权：`x-ttfolio-ctoken` 项目级能力票，由主服务 `/api/content-token` 签发，按项目与用途限定；主 token 不能直接读项目文件。
- `x-ttfolio-actor`：agent 通道通过该头携身份调用既有业务接口，`core/actor.ts` 用 `AsyncLocalStorage` 将后续审计记录归属到 agent；普通界面请求默认归属本应用 / 用户。
- 主文档响应带 nonce CSP；用户内容端口页面使用独立 CSP，禁止脚本外发与表单提交。
- 实时事件：`GET /api/events` 为 SSE，用于文件变更、任务进度、动态页更新等推送。

## 3. 服务端（packages/server）

### 3.1 入口与装配

- `src/index.ts`：读取配置 → 打开数据库并执行迁移与体检 → 校验已登记项目路径 → 启动主服务与只读内容端口 → 启动 Watcher、任务管理、变更流水、每日备份与配额清理 → 写入 `runtime.json`。版本号常量 `version` 位于此文件。
- `src/app.ts`：Fastify 装配、CSP、鉴权钩子、路由注册、统一错误映射、静态托管与前端路由回退。
- `src/config.ts`：数据目录解析（Windows 为 `%APPDATA%\ttFolio\`）、端口、运行态文件与 token 管理。
- `src/context.ts`：应用上下文（数据库、各服务实例），在路由中通过 `fastify.ttfolio` 获取。

### 3.2 路由域（`src/routes/`）

| 文件 | 域 | 主要职责 |
| ---- | -- | -------- |
| `system.ts` | 系统 | health、设置、忽略规则、命令模板、备份 / 恢复、活动记录、导出、库重置 |
| `events.ts` | 事件 | SSE 推送 |
| `projects.ts` | 项目 | 登记、列表、属性、移除、分析、重定位、磁盘改名、目录枚举、集合与标签 |
| `stats.ts` | 统计 | 工作台总览聚合（语言分布、打开频率、提交活跃、体量分布、覆盖度） |
| `scan.ts` | 扫描登记 | 父目录只读扫描出候选项目、忽略名单 |
| `fs.ts` | 文件 | 文件树、读写（冲突三选一）、新建 / 重命名 / 移动复制、删除进回收站、raw、按文件名搜索、草稿 |
| `git.ts` | Git | 状态、diff、暂存 / 放弃、提交、历史、分支、总览 |
| `docs.ts` | 文档 | 文档根 CRUD、自动匹配、挂载、项目文档列表与读写 |
| `archives.ts` | 架构图 | 架构图登记、元数据、入口设置、删除 |
| `search.ts` | 搜索 | 项目 / 文件名 / 内容三档搜索，内容索引构建、状态与取消 |
| `misc.ts` | 杂项 | 回收站、清单、会话、原生对话框、外部打开、待办等 |
| `contract.ts` | 交接契约 | 上下文契约导出与上下文包 |
| `agent.ts` | Agent | Agent 发现与受控读取、资源仓库会话 |
| `media.ts` | 媒体 | 媒体清单、缩略图存在性索引、两级缩略图落盘、配额与统计 |
| `profile.ts` | 个人资料 | 本地单人身份卡（用户名与头像，头像只写数据目录） |
| `changes.ts` | 变更流水 | 动态页增量回读（`since=seq`） |
| `plugins.ts` | 插件 | 列表、安装、启停、卸载、运行、命令贡献、在线市场 |
| `helpers.ts` | 辅助 | 统一响应体 `{ ok, data }` / `{ ok: false, error }` 与错误码映射 |

约定：路由层只做参数校验（zod）与编排，不在路由内直接拼 SQL；所有用户路径先经过 `pathGuard`；错误统一抛出 `AppError` 并由 `helpers.ts` 映射为错误码（定义在 `shared/errors.ts`）。

### 3.3 核心能力（`src/core/`，34 个模块）

| 分组 | 模块 | 说明 |
| ---- | ---- | ---- |
| 安全与身份 | `pathGuard` `contentToken` `actor` `tokenCipher` `openExternal` `exec` | 唯一路径关口；项目级能力票签发与校验；actor 上下文；DPAPI 凭据保护；受控外部打开与子进程执行 |
| 文件系统 | `fsx` `fstask` `ignore` `trash` `backup` `snapshots` `ulid` `errors` | 原子写与编码 / 换行保持；后台文件任务；忽略规则；回收站；备份与保留策略；查看快照；ID 与错误类型 |
| 项目与内容 | `analyzer/` `scanner` `projectAvatar` `dialogs` `sessionSummary` `memory` | 语言统计 / 技术栈 / 类型识别；父目录扫描；项目头像；原生对话框；会话摘要；内存与缓存约束 |
| 变更与审计 | `changes` `changeSource` `watcher` `git` `gitfs` | 变更流水与 burst 归组；改动来源识别；文件监听；Git 执行与只读文件系统访问 |
| 媒体与搜索 | `media` `thumbs` `search` | 媒体索引、主色 / 感知哈希派生；缩略图生成与配额；FTS5 全文索引 |
| 基础设施 | `sse` `tasks` `logger` `plugins/` `renameBatch` `renameSideEffects` | SSE 推送；后台任务管理；pino 日志；插件宿主 / 清单 / 注册表 / 沙箱；批量重命名规划与磁盘副作用同步 |

### 3.4 数据库与迁移（`src/db/`、`src/migrations/`）

- `db/index.ts`：`LibraryStore` 打开 better-sqlite3（WAL 模式），装配各 repo。
- `db/sql.ts`：SQL 执行包装；`db/rowTypes.ts`：行类型。
- `db/repo/`：按领域收口 SQL —— `projectsRepo` `collectionsRepo` `tagsRepo` `filesRepo` `docsRepo` `mediaRepo` `watchRepo` `sessionRepo` `agentSessionRepo` `rulesRepo` `taskRunRepo` `metaRepo` `maintenanceRepo`。
- `db/migrate.ts`：按编号顺序执行未应用的迁移并记录；`integrityCheck` 启动体检。
- `db/repair.ts`：结构漂移自愈；仅真正损坏的库才会改名保留并重建。
- `src/migrations/`：20 个 SQL 文件，从 `0001_init.sql` 到 `0021_project_watch_mode.sql`。**只增不改**：已发布的迁移不再修改，新变更使用新编号。

### 3.5 只读内容端口（`src/static/`）

- `userContent.ts`：独立 Fastify 实例，校验 `x-ttfolio-ctoken`、同源 Host；路由 `/raw`（支持 Range）、`/thumbs`（派生缩略图）、`/arch`（架构图沙箱页面）；零写接口。
- `range.ts`：Range 请求解析与响应组装。

### 3.6 命令行工具（`src/cli/`）

- `migrate-cli.ts`（`npm run migrate`）：离线执行数据库迁移。
- `doctor.ts`（`npm run doctor`）：环境与数据目录体检。

## 4. 前端（packages/web）

- `src/app/`：应用外壳 —— `App.tsx`、`TabContent.tsx`、`tabRoutes.ts`、`store.ts`（zustand 标签与会话状态）、`sse.ts`（SSE 订阅）、`settings.tsx`、`useCloseTab.ts`。
- `src/components/`：通用组件 —— `Sidebar`、`TabBar`、`DetailPanel`、`DomainRail`、`PaneSplit`、`PathBar`、`ProjectBadge`、`StatusBar`、`LanguageBar`、`StateView` 等。
- `src/lib/`：`api.ts`（带 token 的请求封装）、`contentTicket.ts`（内容端口能力票）、`actions.ts`、`format.ts`、`qc.ts`、`ulid.ts` 等。
- `src/theme/`：Ant Design 5 Design Token 单点 `tokens.ts`，另有 `base.css` 与 CodeMirror 主题 `codemirror.ts`；主题目录之外禁止硬编码十六进制颜色。
- `src/hooks/`：`usePaneSize.ts` 等。

### 功能域（`src/features/`，21 个）

| 目录 | 功能 |
| ---- | ---- |
| `activity` | 动态页：改动 burst 时间线与基线差异 |
| `agent` | Agent 实时标签页与资源仓库标签页 |
| `archives` | 架构图查看与快照对比 |
| `command` | `Ctrl+K` 命令注册表与上下文 |
| `compare` | 文件对比 |
| `docs` | 文档库、文档标签页、Markdown / Office 预览 |
| `embed` | 窗口寄宿面板、原生覆盖层守卫 |
| `files` | 文件树、编辑器、图片预览、移动复制、树缓存与查看器分发 |
| `git` | Git 状态、diff、提交、历史 |
| `media` | 媒体库、灯箱、缩略图队列与派生计算 |
| `onboarding` | 首次使用引导 |
| `plugins` | 插件管理与命令贡献 |
| `profile` | 个人资料页 |
| `project` | 项目详情与属性 |
| `rename` | 批量重命名表与规则条 |
| `search` | 搜索结果与内容索引状态 |
| `settings` | 设置页 |
| `terminal` | 集成终端（xterm.js + node-pty） |
| `todos` | 轻量待办 |
| `trash` | 回收站与恢复 |
| `workbench` | 工作台总览、卡片墙 / 表格、集合与视图 |

## 5. 桌面外壳与安装器（electron/、installer/）

- `electron/main.cjs`：创建窗口（`titleBarOverlay` 原生窗控）、进程内启动服务端、注册 IPC（原生对话框、终端 PTY、窗口寄宿、检查更新等）、单实例锁与生命周期管理。
- `electron/preload.cjs`：通过 `contextBridge` 暴露受控的桌面能力，渲染进程不直接接触 Node。
- `electron/embed-host.cjs`：基于 koffi 调用 Win32 API 实现窗口寄宿（SetParent / 样式修正 / 尺寸同步 / 焦点与输入转发），详见 [窗口寄宿](features/window-hosting.md)。
- `installer/`：NSIS 自定义安装器与安装脚本（`install.cjs`、`main.cjs`、`preload.cjs`、`sfx.nsi`），支持自定义安装目录与中文路径，默认无需管理员权限。
- `electron-builder.yml`：打包配置；`electron/build/` 存放图标等构建资产。

## 6. 数据目录

运行时数据位于应用数据目录（Windows：`%APPDATA%\ttFolio\`），**不写入任何项目目录**：

| 路径 | 内容 |
| ---- | ---- |
| `library.db`（含 WAL 文件） | 项目、集合、标签、会话、媒体索引、变更流水、设置等 |
| `backups/` | 每日自动备份与保留策略 |
| `trash/` | 回收站文件与原路径元数据 |
| `thumbs/` | 缩略图等可重建派生数据（受配额约束） |
| `logs/` | 运行日志 |
| `runtime.json` | 当前运行端口等信息 |
| `token` | 主服务访问令牌（桌面版经 DPAPI 保护） |

卸载默认保留该目录；手动备份 / 恢复可在设置页或通过 `library.db` 与 `backups/` 完成。

## 7. 脚本

| 命令 | 脚本 | 说明 |
| ---- | ---- | ---- |
| `npm run dev` | `scripts/dev.mjs` | 开发模式：Vite + Fastify 热重载（`predev` 先校正 better-sqlite3 ABI） |
| `npm run build` | workspace 构建 | 依次构建 shared、server、web |
| `npm run start` | `tsx packages/server/src/index.ts` | 直接启动服务端 |
| `npm run typecheck` | tsc | shared / server / web 三包严格检查 |
| `npm run lint` | eslint + prettier | ESLint 0 警告 + 格式检查 |
| `npm run format` / `format:check` | prettier | 格式化与检查 |
| `npm run test` | vitest | 单元与集成测试（`pretest` 校正 ABI） |
| `npm run test:e2e` | playwright | 端到端测试（`pretest:e2e` 校正 ABI 并构建） |
| `npm run migrate` | `scripts/migrate.mjs` | 离线运行数据库迁移 |
| `npm run doctor` | `scripts/doctor.mjs` | 环境与数据目录体检 |
| `npm run verify` | `scripts/verify.mjs` | 静态门禁：路径越界写法、主题硬编码颜色等 |
| `npm run audit:prod` | npm audit | 生产依赖高危漏洞审计 |
| `npm run build:server` | `scripts/build-server.mjs` | 构建服务端产物 |
| `npm run dist:win` | `scripts/dist-win.mjs` | 构建 Electron 外壳与 Windows 安装包，含产物自检与冒烟 |
| `npm run release:verify` | `scripts/verify-release.mjs` | 校验发布产物与元数据 |
| `npm run abi:node` / `abi:electron` | `scripts/check-abi.mjs` | 在 Node ABI 与 Electron ABI 之间切换 better-sqlite3 原生模块 |

辅助脚本：`scripts/create-release.mjs`（创建发布）、`scripts/pack-custom-installer.mjs`（自定义安装器）、`scripts/e2e-server.mjs`（e2e 测试服务）、`scripts/make-icon.mjs`（图标生成）、`scripts/verify-dist-electron.mjs`（外壳产物校验）。

## 8. 测试与持续集成

- **单元与集成**：Vitest，53 个测试文件、373 条用例，覆盖 shared 契约、core 模块（pathGuard、renameBatch、media、thumbs、scanner、memory、actor、tokenCipher 等）、数据库迁移与修复、路由集成（活动、核心、文件系统、Git、媒体、组织）以及真实 SQLite / git 夹具。
- **端到端**：Playwright，8 条用例分布在 7 个文件（`tests/e2e/`：`main-flow`、`rename`、`session-recovery`、`sidebar`、`trash-restore`、`tree-cache` 及 `helpers.ts`）。
- **CI**（`.github/workflows/ci.yml`）：push / PR 触发 typecheck、lint、test；e2e 通过 `workflow_dispatch` 手动触发。
- 本地提交前建议依次运行：`npm run verify` → `npm run typecheck` → `npm run lint` → `npm run test`。

## 9. 发布流程

1. 同步版本号三处：`package.json`、`package-lock.json`、`packages/server/src/index.ts`（`version` 常量）。
2. 在 `CHANGELOG.md` 顶部增加对应版本章节。
3. 通过全部门禁后执行 `npm run dist:win`，产物位于 `dist-installer/`；`npm run release:verify` 做发布自检。
4. 打标签并推送：`git tag -a vX.Y.Z -m "ttFolio vX.Y.Z"` → `git push origin main --tags`。
5. 按 [发布说明模板](release-notes-template.md) 撰写 GitHub Release 正文并上传安装包与校验值。

> [!NOTE]
> 打包会把本机 `node_modules` 中 `better-sqlite3` 切到 Electron ABI（当前 Electron 149 / Node 22 ABI 127）。打包后继续开发，请运行 `npm run abi:node`（或 `npm rebuild better-sqlite3`）恢复。

## 10. 关键不变量与性能护栏

- **路径关口唯一**：所有涉及用户路径的操作必须经过 `core/pathGuard.ts`；禁止用字符串 `startsWith` 判断包含关系（`scripts/verify.mjs` 与 ESLint 双重检查）。
- **写文件原子化**：写用户文件先写同目录临时文件 → fsync → rename；保存前比对 `{ mtime, size, sha256 }` 基线，冲突返回 409 由用户选择对比 / 覆盖 / 放弃。
- **编码与换行保持**：识别 UTF-8 / BOM / UTF-16LE / UTF-16BE / GBK 与 CRLF / LF / MIXED，原样写回。
- **删除进回收站**：不直接 unlink 用户文件，恢复时回到原路径。
- **迁移只增不改**：发布后的 SQL 迁移不修改。
- **性能上限**：单次分析最多统计 20 万个文件（超出标记「部分」）；目录下超过 200 条的列表不预取 `size` / `mtime`（`statDeferred`，按需查询）；文件监听变更防抖 / 缓存滞后约 400ms；缩略图有全库配额与淘汰策略。

更多实现细节与修改入口请阅读 [代码地图](CODEMAP.md) 与 [架构与功能逻辑图](architecture.html)。