<div align="center">

<img src="docs/images/banner.svg" alt="ttFolio — 本地项目工作台 / Local-first project workbench" width="100%">

**本地项目工作台 · 看得见 AI 改了什么**

把硬盘上的项目文件夹放回同一个桌面窗口里管：看文件、翻素材、批量改名、跑终端、看 Git，也给「边跟 AI 聊边改代码」的 vibe coding 留了一个看得见的工位。

[![Release](https://img.shields.io/github/v/release/TT-Tao178/ttfolio?label=release&color=1677ff)](https://github.com/TT-Tao178/ttfolio/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6.svg)](#获取方式)
[![CI](https://github.com/TT-Tao178/ttfolio/actions/workflows/ci.yml/badge.svg)](https://github.com/TT-Tao178/ttfolio/actions/workflows/ci.yml)
[![Node](https://img.shields.io/badge/Node-%E2%89%A522-339933.svg)](package.json)

简体中文 | [English](README.en.md)

[快速下载](#快速下载) · [界面展示](#界面展示) · [核心功能](#核心功能) · [文档](#文档) · [参与贡献](#参与贡献)

</div>

---

## ttFolio 是什么

ttFolio 是一个 **Windows 本地项目工作台**。登记一次项目目录之后，你不必再在资源管理器、图片查看器、终端、编辑器和 Git 客户端之间来回切换。

它主要做三件事：

- **给项目一个总台**：登记、分析、分组、打标签、搜索，一眼看到每个项目的语言构成和最近改动；
- **给媒体资源一个可视化浏览台**：图片 / 音频 / 视频统一入库，两级缩略图、12 色主色筛选、感知哈希找相似，派生数据绝不写回你的项目目录；
- **给 AI 编程一个可见的工位**：集成终端、窗口寄宿、Git，以及把每轮改动按来源（agent / 本应用 / 外部）列出来的「动态」页——AI 改了什么，一目了然。

## 快速下载

> [!TIP]
> 到 [Releases](https://github.com/TT-Tao178/ttfolio/releases/latest) 下载最新版 `ttFolio-Setup-x.y.z.exe`，双击安装即可，**无需安装 Node.js 或其他运行环境**。

- 适用系统：Windows 10 / 11 x64；可自定义安装目录（支持中文路径），无需管理员权限。
- 数据位置：`%APPDATA%\ttFolio\`（项目索引库、缩略图、回收站、备份与日志）；卸载默认不删除数据。
- 安装包未做代码签名：SmartScreen 提示时选择「更多信息 → 仍要运行」；首次启动可能被杀软全量扫描（约 1 分钟），之后通常数秒内启动。

## 界面展示

> 截图中的项目名、路径与内容均为演示用合成占位数据。

| 工作台总览 | 文件浏览与编辑 |
| :--: | :--: |
| ![工作台总览](docs/images/overview.png) | ![项目文件](docs/images/project-files.png) |
| KPI、聚合语言构成、集合与最近打开 | 懒加载文件树、CodeMirror 6、标签与备注 |

| Agent 动态页 | Git 历史 |
| :--: | :--: |
| ![agent 改动一览](docs/images/agent-changes.png) | ![Git 历史](docs/images/git-history.png) |
| 每轮改动按 burst 归组，来源徽标区分 agent / 本应用 / 外部；右侧看当前内容或与基线差异 | 工作区状态与提交历史；Git 页面只做本地操作，不存储凭据 |

| 批量重命名 | 命令面板（`Ctrl+K`） |
| :--: | :--: |
| ![批量重命名](docs/images/batch-rename.png) | ![命令面板](docs/images/command-palette.png) |
| 整表列出、按规则批量生成新名、冲突行内标红，确认前不动磁盘 | 项目 / 文件 / 内容三档搜索，命中高亮 |

| 媒体资源库 | 灯箱预览 |
| :--: | :--: |
| ![媒体资源库](docs/images/media-library.png) | ![灯箱预览](docs/images/media-lightbox.png) |
| 左侧媒体树按目录收紧范围；主色筛选（12 色桶）与条件标签 | 大图灯箱：原图、缩放、上一张 / 下一张、找相似 |

| Markdown 阅读 | 集成终端 |
| :--: | :--: |
| ![Markdown 阅读](docs/images/markdown-reading.png) | ![集成终端](docs/images/terminal.png) |
| 默认渲染标题、表格、代码块与内嵌图片；左侧大纲一点即跳 | 多标签 PowerShell，起始目录就是当前项目；与 Git 页签同屏 |

| 多套外观主题 | 全文搜索 |
| :--: | :--: |
| ![外观主题](docs/images/themes.png) | ![全文搜索](docs/images/search.png) |
| 同一界面 8 套外观（图中：浅色 / 电红发光 / 赛博朋克 / 极简手绘） | 项目 / 文件名 / 文件内容三档搜索，内容命中带片段 |

界面提供 8 种外观：浅色、深色、电红发光、赛博朋克、极简手绘、流光玻璃、最伟大的主题，以及跟随系统，桌面版标题栏同步；顶栏主题下拉与设置页「外观」列出同一份主题清单。

## 核心功能

| 模块 | 你能做什么 | 深入了解 |
| ---- | ---------- | -------- |
| **本地文件管理** | 登记与分析项目（语言占比按 Linguist 口径）、懒加载文件树、CodeMirror 6 编辑、图片 / PDF / Office 预览；草稿保护、外部修改检测、保存冲突三选一；UTF-8 / BOM / UTF-16 / GBK 与 CRLF / LF 原样写回；右键复制 / 移动 / 重命名 / 复制路径 / 在资源管理器定位；删除一律进回收站，可恢复原路径 | [技术文档](docs/technical.md) |
| **命令面板与搜索** | `Ctrl+K` 呼出命令面板；项目名 / 文件名 / 文件内容三档搜索（SQLite FTS5，中文友好，增量索引） | [代码地图](docs/CODEMAP.md) |
| **Agent 动态页** | 把每一轮改动按时间归成 burst，逐条列出被创建 / 修改 / 删除的文件；来源徽标区分 **agent / 本应用 / 外部改动**；点开任一文件看当前内容，或切换到与 Git HEAD 基线的差异，不用翻聊天记录猜它刚才动了什么 | [Agent 动态页](docs/features/agent-activity.md) |
| **窗口寄宿与终端** | 集成终端底部可开合、多标签、每标签独立 shell，输出里的项目路径可点击直达文件；把 Cursor / VS Code / 浏览器这类窗口嵌成标签页里的原生子窗口，键盘、鼠标与输入法原生直达；自带轻量待办与文件对比；关掉再开，标签集合与位置仍在 | [窗口寄宿](docs/features/window-hosting.md) |
| **媒体资源可视化管理** | 扫描项目内的图片 / 音频 / 视频，以缩略图墙统一浏览；两级缩略图（640 网格 / 1920 灯箱）；12 色主色筛选；灯箱里「找相似」按感知哈希（汉明距离 ≤ 10）筛选；缩略图与派生数据只写应用数据目录，绝不落进你的项目 | [媒体资源管理](docs/features/media-library.md) |
| **文件批量重命名** | 文件 / 文件夹两种模式，选目录后整表列出；每行直接改新名，扩展名固定在右侧；规则条支持替换、序号与一键重置；预检九类冲突并标红，有冲突不允许提交；每块 200 条分块执行、可取消；撤销仅本次会话有效，循环依赖自动借临时名中转；缩略图、媒体索引、最近打开与搜索索引同步更新 | [批量重命名](docs/features/batch-rename.md) |
| **Git** | 工作区状态、diff、暂存、提交、历史与分支切换；仅本地操作，不做 push/pull，不存储凭据 | [技术文档](docs/technical.md) |
| **文档与架构图** | Markdown 自动发现与渲染、外部文档挂载；架构图目录内的 HTML / 图片 / 文本分栏预览（独立只读端口 + iframe 沙箱）；内置[架构与功能逻辑图](docs/architecture.html) | [架构与功能逻辑图](docs/architecture.html) |
| **集合 · 标签 · 视图** | 项目归类（集合可嵌套）、标签过滤、自定义视图、卡片墙 / 表格视图、失效项目一键重新定位；工作台总览聚合 KPI、需要关注的项目、语言构成与最近提交 | [技术文档](docs/technical.md) |

## 获取方式

### 普通用户：安装包

- 下载：[Releases](https://github.com/TT-Tao178/ttfolio/releases/latest) → `ttFolio-Setup-x.y.z.exe`
- 系统：Windows 10 / 11 x64
- 数据目录：`%APPDATA%\ttFolio\`；卸载默认不删除数据
- 更新：应用内「检查更新」会提示新版本并引导下载（安装包未签名，因此不做静默自动更新）

> [!WARNING]
> 首次运行请留意三点：
> 1. **SmartScreen 提示**：安装包未做代码签名，请选择「更多信息 → 仍要运行」；
> 2. **首次启动较慢**：杀毒软件可能对解压后的程序做一次全量扫描（约 1 分钟），之后通常数秒内启动；
> 3. **不要挂整盘**：可以登记任何本地目录，但请登记具体的项目目录或父目录（如 `D:\Projects`）再用集合分组；登记 `D:\` 或 `C:\` 根目录会触发对整个磁盘的递归扫描，几十万文件时耗时很久，操作范围也会变成整盘。详见 [常见问题](docs/faq.md#为什么不要登记整个磁盘根目录)。

### 从源码运行

需要 Node.js ≥ 22；Git 可选（缺失时 Git 页签不可用，其余功能正常）。

```bash
npm install
npm run dev        # 后端 127.0.0.1:7717 + 前端 localhost:5173
```

| 命令 | 说明 |
| ---- | ---- |
| `npm run dev` | 开发模式（Vite + Fastify 热重载） |
| `npm run typecheck` | TypeScript 严格检查（shared / server / web 三包） |
| `npm run lint` | ESLint + Prettier 检查，0 警告容忍 |
| `npm run test` | Vitest 单元与集成测试（真实 SQLite / git 夹具） |
| `npm run test:e2e` | Playwright 端到端测试 |
| `npm run build` | 生产构建 |
| `npm run dist:win` | 打包 Windows 安装包（含产物自检与真实启动冒烟） |

> [!NOTE]
> 打包会把本机 `node_modules` 中的 `better-sqlite3` 切到 Electron ABI；继续开发前运行 `npm rebuild better-sqlite3`（或 `node scripts/check-abi.mjs --fix`）恢复 Node ABI。完整脚本说明见 [技术文档 · 脚本](docs/technical.md#7-脚本)。

## 文档

| 文档 | 内容 |
| ---- | ---- |
| [文档索引](docs/README.md) | 所有对外文档的入口 |
| [技术文档](docs/technical.md) | 架构、运行形态与端口、路由域、核心模块、数据库迁移、前端结构、桌面外壳、测试与发布流程 |
| [代码地图](docs/CODEMAP.md) | 「改 X 去哪」：目录结构、常见改动入口、关键不变量、新增路由 / 功能的步骤 |
| [常见问题](docs/faq.md) | 安装与杀软提示、数据目录、性能上限、ABI 报错、端口占用等 |
| [Agent 动态页](docs/features/agent-activity.md) | 改动归组、来源识别、基线对比与使用建议 |
| [窗口寄宿](docs/features/window-hosting.md) | 原生子窗口寄宿的原理、限制与常见问题 |
| [批量重命名](docs/features/batch-rename.md) | 规则、九类冲突预检、执行与撤销语义 |
| [媒体资源管理](docs/features/media-library.md) | 缩略图、主色、感知哈希与派生数据隔离 |
| [安全模型](docs/features/security-model.md) | 本地监听、路径关口、只读内容端口、凭据与隐私边界 |
| [架构与功能逻辑图](docs/architecture.html) | 可离线打开的单页静态架构图 |
| [更新记录](CHANGELOG.md) | 各版本变更 |
| [贡献指南](CONTRIBUTING.md) | 开发环境、目录命名、提交规范、本地门禁与 AI 工具使用规则 |

## 技术栈与架构

| 层 | 选型 |
| -- | ---- |
| 桌面外壳 | Electron + NSIS（`titleBarOverlay` 原生窗控）、node-pty、koffi（Win32 窗口寄宿） |
| 前端 | React 19 + TypeScript + Vite、Ant Design 5、zustand、TanStack Query / Virtual、CodeMirror 6、xterm.js |
| 服务端 | Fastify、better-sqlite3（SQLite WAL）、chokidar、zod、pino |
| 共享契约 | `packages/shared`：类型、zod schema、错误码枚举、常量、媒体与 semver 工具 |
| 测试 | Vitest（单元 / 集成）、Playwright（e2e） |

```text
React SPA (packages/web)
   │  HTTP /api/*  ·  SSE /api/events  ·  只读内容端口 /raw /thumbs
   ▼
Fastify (packages/server)
   ├─ routes/   参数校验(zod) → 守卫(pathGuard) → 业务 → 统一信封 {ok,data} | {ok:false,error}
   ├─ core/     纯能力：fsx(原子写/编码)  git  trash  search  watcher  tasks  analyzer  sse …
   ├─ db/       repo/* 收口 SQL；src/migrations/*.sql 只增不改
   └─ static/   userContent.ts 独立只读端口（图片/音视频/原始文件，支持 Range）
   ▼
磁盘（真相） + SQLite（索引）
```

- 依赖方向单向：`web → shared`、`server → shared`，`shared` 只依赖 zod。
- 桌面版由 `electron/main.cjs` 在进程内启动服务端，不依赖系统 Node；源码 / 浏览器版没有桌面外壳，直接访问本地服务。
- 仓库共 350+ 个文件：服务端 18 个路由文件、34 个 core 模块、20 个迁移脚本；前端 21 个功能域；53 个测试文件 / 373 条单元与集成测试、8 条 e2e。完整统计见 [技术文档](docs/technical.md)。

## 设计与安全

- **纯本地**：服务只监听 `127.0.0.1`（主服务默认 `7717`，只读内容端口 `+100`）；无遥测，除你显式触发的操作（检查更新、Git、打开资源管理器等）外不出网。
- **路径只有一个关口**：所有用户路径经 `core/pathGuard.ts`（危险段检查 → realpath → 白名单包含），白名单根就是被登记的项目目录；不用字符串 `startsWith` 判越界。
- **磁盘是真相**：分析 / 浏览 / 搜索只读不写盘；写用户文件走「同目录临时文件 + fsync + rename」原子替换。
- **删除即回收站**：删除只移动位置，可恢复原路径。
- **内容只读端口**：原始文件与缩略图走独立只读端口，需要项目级只读能力票；写入口只在主服务。
- **派生数据隔离**：缩略图、索引、备份、回收站只写应用数据目录，不写进项目目录。
- **迁移只增不改**：`migrations/00XX_*.sql` 一旦发布不再修改，新增走新编号；启动时自动体检、真损坏才改名自愈。
- **凭据不出本机**：GitHub Token 经 Windows DPAPI 加密存放在应用数据目录，不写日志、不进前端产物。

安全漏洞请按 [SECURITY.md](SECURITY.md) 中的方式私下报告；完整边界说明见 [安全模型](docs/features/security-model.md)。

## 参与贡献

- 欢迎先开 [Issue](https://github.com/TT-Tao178/ttfolio/issues) 对齐方向，再提交 PR；[CONTRIBUTING.md](CONTRIBUTING.md) 里有目录约定、命名规则、提交规范、本地门禁与 AI 工具使用规则。
- 参与本项目即表示同意遵守 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)；安全漏洞请按 [SECURITY.md](SECURITY.md) 私下报告。

如果 ttFolio 对你有帮助，给个 Star ⭐ 是最好的支持。

## 致谢

ttFolio 站在这些开源项目的肩膀上：

[Electron](https://www.electronjs.org/) · [React](https://react.dev/) · [Vite](https://vite.dev/) · [Ant Design](https://ant.design/) · [zustand](https://github.com/pmndrs/zustand) · [TanStack Query](https://tanstack.com/query) / [Virtual](https://tanstack.com/virtual) · [CodeMirror 6](https://codemirror.net/) · [xterm.js](https://xtermjs.org/) · [Fastify](https://fastify.dev/) · [better-sqlite3](https://github.com/WiseLibs/better-sqlite3) · [chokidar](https://github.com/paulmillr/chokidar) · [zod](https://zod.dev/) · [pino](https://getpino.io/) · [node-pty](https://github.com/microsoft/node-pty) · [koffi](https://koffi.dev/) · [pdf.js](https://mozilla.github.io/pdf.js/) · [docx-preview](https://github.com/VolodymyrBaydalka/docxjs) · [SheetJS](https://sheetjs.com/) · [Vitest](https://vitest.dev/) · [Playwright](https://playwright.dev/)

## 许可证

[MIT](LICENSE) © TT-Tao178