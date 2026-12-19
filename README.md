<div align="center">

# ttFolio

**本地项目文件管理台** — 把硬盘上的项目文件夹放回同一个界面里管：看文件、翻图片素材、批量改名，也给「边跟 AI 聊边改代码」的小项目留了个工位。

简体中文 | [English](README.en.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6.svg)](https://github.com/TT-Tao178/ttfolio/releases)
[![Version](https://img.shields.io/github/v/release/TT-Tao178/ttfolio?label=version&color=1677ff)](https://github.com/TT-Tao178/ttfolio/releases)
[![CI](https://github.com/TT-Tao178/ttfolio/actions/workflows/ci.yml/badge.svg)](https://github.com/TT-Tao178/ttfolio/actions/workflows/ci.yml)

</div>

登记一次项目目录之后，不必再在资源管理器、图片查看器、终端、编辑器和 Git 客户端之间来回切换。

- **给项目一个总台**：登记、分析、分组、打标签、搜索，一眼看到每个项目的语言构成和最近改动
- **给素材一个只读的浏览台**：两级缩略图、主色筛选、感知哈希找相似，派生数据绝不写回你的项目目录
- **给 AI 编程一个可见的工位**：集成终端、窗口寄宿、Git，以及把每轮改动按来源（agent / 本应用 / 外部）列出来的「动态」页

## 核心功能

### 1. 本地项目文件管理

- **登记与分析** — 粘贴路径、文件夹对话框或父目录批量登记；自动识别项目类型、语言占比（Linguist 口径）、技术栈与 Git 摘要
- **浏览与编辑** — 懒加载文件树、CodeMirror 6、图片 / PDF / Office 预览；草稿保护、外部修改检测、保存冲突三选一；UTF-8 / BOM / UTF-16 / GBK 与 CRLF / LF 原样保持
- **文件操作** — 右键复制 / 移动 / 重命名 / 复制路径 / 在资源管理器定位；删除一律进回收站，可恢复原路径
- **搜索** — `Ctrl+K` 命令面板，项目名 / 文件名 / 文件内容三档搜索（SQLite FTS5，中文友好，增量索引）

### 2. vibe coding 工位：看得见 AI 改了什么

- **动态页** — 把每一轮改动按时间归成 burst，逐条列出被创建 / 修改 / 删除的文件；来源徽标区分 **agent / 本应用 / 外部改动**。点开任一文件可看当前内容，或切换到与 Git HEAD 基线的差异，不用翻聊天记录猜它刚才动了什么
- **集成终端** — 底部可开合、多标签、每标签独立 shell；输出里的项目路径可点击直达文件
- **窗口寄宿** — 把 Cursor / VS Code / 浏览器这类窗口直接嵌成标签页里的原生子窗口，键盘、鼠标与输入法原生直达
- **Git** — 工作区状态、diff、暂存、提交、历史与分支切换；不做 push/pull，不存储凭据
- **会话恢复与待办** — 关掉再开，标签集合与位置仍在；自带轻量待办清单与文件对比

### 3. 图片与素材资源管理

- **媒体库** — 扫描项目内的图片 / 音频 / 视频，两级缩略图（640 网格 / 1920 灯箱）
- **快速找图** — 12 色主色筛选；灯箱里「找相似」按感知哈希（汉明距离 ≤ 10）筛选
- **只读安全** — 缩略图与派生数据只写应用数据目录，绝不落进你的项目

### 4. 文件批量重命名

- **两种模式** — 文件 / 文件夹，选目录后整表列出
- **像改表格一样** — 每行直接改新名，扩展名固定在右侧不参与输入
- **规则条** — 替换（留空即删除）、序号（起始 / 位数）、一键重置
- **预检九类冲突** — 目标已存在 / 组内撞名 / 非法字符 / Windows 保留名 / 结尾空格与点 / 空名 / 超长 / 仅大小写 / 无权限；行内标红并说明原因，有冲突不允许提交
- **分块执行** — 每块 200 条，带进度、可取消；撤销仅本次会话有效，循环依赖（A→B、B→A）自动借临时名中转
- **改完不漏** — 缩略图、媒体索引、最近打开、搜索索引同步更新

### 还有

- **集合 · 标签 · 视图** — 项目归类（集合可嵌套）、标签过滤、自定义视图、卡片墙 / 表格视图、失效项目一键重新定位
- **工作台总览** — KPI、需要关注的项目、聚合语言构成、跨项目最近提交
- **文档与架构图** — Markdown 自动发现与渲染、外部文档挂载；架构图目录内的 HTML / 图片 / 文本分栏预览（独立只读端口 + iframe 沙箱）
- **主题** — 浅色 / 深色 / 电红发光 / 赛博朋克 / 极简手绘 / 跟随系统，桌面版标题栏同步
- **桌面版** — Electron + NSIS 安装包，服务端进程内运行，原生文件对话框，内置检查更新

## 界面截图

> 截图中的项目名与路径均为演示用合成占位数据。

工作台总览（默认浅色）：KPI、聚合语言构成、集合与「最后打开」时间

![工作台总览](docs/images/overview.png)

文件浏览与编辑（电红发光主题）：懒加载文件树、CodeMirror 6、标签与备注

![项目文件](docs/images/project-files.png)

动态页：每轮改动按 burst 归组，来源徽标区分 **agent**（紫）/ 本应用 / 外部；右侧看当前内容或与基线差异

![agent 改动一览](docs/images/agent-changes.png)

Git：工作区状态与提交历史（不做 push/pull，不存储凭据）

![Git 历史](docs/images/git-history.png)

批量重命名：整表列出、按规则生成新名、冲突行内标红，确认前不动磁盘

![批量重命名](docs/images/batch-rename.png)

命令面板（`Ctrl+K`）：项目 / 文件 / 内容三档搜索，命中高亮

![命令面板](docs/images/command-palette.png)

## 下载与安装

从 [Releases](https://github.com/TT-Tao178/ttfolio/releases) 下载 `ttFolio-Setup-x.y.z.exe`。

- Windows 10/11 x64，无需安装 Node.js 或其他运行环境
- 可自定义安装目录（支持中文路径），无需管理员权限
- 数据保存在 `%APPDATA%\ttFolio\`，卸载默认不删除数据
- 安装包**未做代码签名**：SmartScreen 提示时选择「更多信息 → 仍要运行」；首次启动可能被杀软全量扫描（约 1 分钟），之后通常数秒内启动

## 从源码运行

需要 Node.js ≥ 22；Git 可选（缺失时 Git 页签不可用，其余功能正常）。

```bash
npm install
npm run dev        # 后端 127.0.0.1:7717 + 前端 localhost:5173
```

| 命令                  | 说明                                                  |
| --------------------- | ----------------------------------------------------- |
| `npm run dev`         | 开发模式（Vite + Fastify 热重载）                     |
| `npm run typecheck`   | TypeScript 严格检查（shared / server / web 三包）     |
| `npm run lint`        | ESLint + Prettier 检查，0 警告容忍                    |
| `npm run test`        | Vitest 单元与集成测试（真实 SQLite / git 夹具）       |
| `npm run test:e2e`    | Playwright 端到端测试                                 |
| `npm run build`       | 生产构建                                              |
| `npm run dist:win`    | 打包 Windows 安装包（含产物自检与真实启动冒烟）       |

> 打包会把本机 `node_modules` 中的 `better-sqlite3` 切到 Electron ABI；继续开发前运行 `npm rebuild better-sqlite3`（或 `node scripts/check-abi.mjs --fix`）恢复 Node ABI。

## 技术栈与架构

| 层       | 选型                                                                 |
| -------- | -------------------------------------------------------------------- |
| 桌面外壳 | Electron + NSIS（`titleBarOverlay` 原生窗控）、node-pty、koffi        |
| 前端     | React + TypeScript + Vite、Ant Design 5、zustand、TanStack Query / Virtual、CodeMirror 6、xterm.js |
| 服务端   | Fastify、better-sqlite3（SQLite WAL）、chokidar、zod、pino            |
| 共享契约 | `packages/shared`：类型、zod schema、错误码枚举、常量                 |
| 测试     | Vitest（单元 / 集成）、Playwright（e2e）                              |

```text
React SPA (packages/web)
   │  HTTP /api/*  ·  SSE /api/events  ·  只读内容端口 /raw /thumbs
   ▼
Fastify (packages/server)
   ├─ routes/   参数校验(zod) → 守卫(pathGuard) → 业务 → 统一信封 {ok,data} | {ok:false,error}
   ├─ core/     纯能力：fsx(原子写/编码)  git  trash  search  watcher  tasks  analyzer  sse …
   ├─ db/       repo/* 收口 SQL；migrations/*.sql 只增不改
   └─ static/   userContent.ts 独立只读端口（图片/音视频/原始文件，支持 Range）
   ▼
磁盘（真相） + SQLite（索引）
```

- 依赖方向单向：`web → shared`、`server → shared`，`shared` 不依赖任何包。
- 桌面版由 `electron/main.cjs` 在进程内启动服务端，不依赖系统 Node；源码 / 浏览器版没有桌面外壳，直接访问本地服务。

## 设计与安全

这些不是口号，而是仓库里可查的实现约束：

- **纯本地**：服务只监听 `127.0.0.1`（主服务默认 `7717`，只读内容端口 `+100`）；无遥测，除你显式触发的操作（检查更新、Git、打开资源管理器等）外不出网。
- **路径只有一个关口**：所有用户路径经 `core/pathGuard.ts`（危险段检查 → realpath → 白名单包含），白名单根就是被登记的项目目录；不用字符串 `startsWith` 判越界。
- **磁盘是真相**：分析 / 浏览 / 搜索只读不写盘；写用户文件走「同目录临时文件 + fsync + rename」原子替换。
- **删除即回收站**：删除只移动位置，可恢复原路径。
- **内容只读端口**：原始文件与缩略图走独立只读端口，需要项目级只读能力票；写入口只在主服务。
- **派生数据隔离**：缩略图、索引、备份、回收站只写应用数据目录，不写进项目目录。
- **迁移只增不改**：`migrations/00XX_*.sql` 一旦发布不再修改，新增走新编号；启动时自动体检、真损坏才改名自愈。
- **凭据不出本机**：GitHub Token 经 Windows DPAPI 加密存放在应用数据目录，不写日志、不进前端产物。

安全漏洞请按 [SECURITY.md](SECURITY.md) 中的方式私下报告。

## 项目状态与已知边界

- 当前版本 **0.8.4**，Windows 优先、个人维护；issue 与 PR 欢迎，响应以尽力而为为准。
- **明确不做**：Git push/pull 与凭据管理、多用户 / 账号体系、云同步、AI 内容生成、IDE 能力。
- **已知限制**：
  - 安装包未签名，因此只提供「手动检查 + 引导下载」，不做静默自动更新；
  - 文件树缓存按项目整体作废，外部改动最多滞后约 400ms；
  - 大目录（> 200 条）不预设 `size` / `mtime`，需要时按需查询；
  - 单次分析最多统计 20 万个文件，超出会停止并标记「部分」。
- **关于把整个硬盘挂进来**：可以登记，但 ttFolio 会先要求确认。登记即触发一次递归扫描（跳过 `node_modules`、`.git`），几十万文件时可能耗时很久；操作范围也会变成整盘。建议登记具体的项目目录或父目录（如 `D:\Projects`），再用集合分组，不要挂 `D:\` 或 `C:\` 这类根目录。

## 参与贡献

- 先开 Issue 对齐方向，再提交 PR；[CONTRIBUTING.md](CONTRIBUTING.md) 里有目录约定、命名规则、提交规范与本地门禁。
- 参与本项目即表示同意遵守 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。
- 本仓库 **不发布** 内部开发台账、过程记录与决策草稿；提交内容请只包含源码、配置与对外文档。

## 更新记录与许可

- 变更日志：[CHANGELOG.md](CHANGELOG.md)
- 许可证：[MIT](LICENSE) © TT-Tao178