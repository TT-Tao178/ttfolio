<div align="center">

# ttFolio

**本地项目文件管理台** · a local project file manager

简体中文 | [English](README.en.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6.svg)](../../releases)
[![Version](https://img.shields.io/github/v/release/TT-Tao178/ttfolio?label=version&color=1677ff)](CHANGELOG.md)

</div>

ttFolio 把硬盘上的项目文件夹放回同一个界面里管：看文件、翻图片素材、批量改名，也给「边跟 AI 聊边改代码」的小项目留了个工位——
AI 改完，你能一眼看到它动了哪些文件、改成了什么样。

登记一次之后，不必再在资源管理器、图片查看器、终端和编辑器之间来回切换。

## 能做什么

四个场景，一个窗口。

### 本地项目文件管理

- **登记与分析** —— 粘贴路径 / 文件夹对话框 / 父目录批量登记；自动识别项目类型、语言占比（Linguist 口径）、技术栈与 Git 摘要
- **浏览与编辑** —— 懒加载文件树、CodeMirror 6、草稿保护、外部修改检测、保存冲突三选一；UTF-8/BOM/UTF-16/GBK 与 CRLF/LF 原样保持
- **文件操作** —— 右键复制 / 移动 / 重命名 / 复制路径 / 在资源管理器定位，面包屑逐级定位；删除一律进回收站，可恢复原路径
- **搜索** —— Ctrl+K 命令面板，项目名 / 文件名 / 文件内容三档搜索（SQLite FTS5，中文友好，增量索引）

### vibe coding 小项目管理

- **看得见 agent 改了什么** —— 这是 ttFolio 和"纯终端 + AI"最大的区别：「动态」页把每一轮改动按时间归成
  burst，逐条列出被创建 / 修改 / 删除的文件；来源徽标区分 **agent / 本应用 / 外部改动**（谁动的也看得见）；
  点开任一文件看当前内容，或切换到与基线（git HEAD）的差异。不用翻聊天记录、也不用凭记忆猜"它刚才到底改了哪些文件"
- **集成终端** —— 底部可开合、多标签、每标签独立 shell；输出里的项目路径可点击直达文件
- **窗口寄宿** —— 把 Cursor / VS Code / 浏览器这类窗口直接嵌成标签页里的原生子窗口，键盘、鼠标与输入法原生直达
- **Git** —— 工作区状态、diff、暂存、提交、历史与分支切换；不做 push/pull，不存储凭据
- **会话恢复** —— 关掉再开，标签集合与位置仍在；配有轻量待办清单

### 图片与素材资源管理

- **媒体库** —— 扫描项目内的图片 / 音频 / 视频，两级缩略图（640 网格 / 1920 灯箱）
- **快速找图** —— 12 色主色筛选；灯箱里「找相似」按感知哈希（汉明距离 ≤10）筛
- **只读安全** —— 缩略图与派生数据只写应用数据目录，绝不落进你的项目

### 文件批量重命名

- **两种模式** —— 文件 / 文件夹，选目录后整表列出
- **像改表格一样** —— 每行直接改新名，扩展名固定在右侧不参与输入，光标落在末尾
- **规则条** —— 替换（留空即删除）、序号（起始 / 位数）、一键重置
- **预检九类冲突** —— 目标已存在 / 组内撞名 / 非法字符 / Windows 保留名 / 结尾空格与点 / 空名 / 超长 / 仅大小写 / 无权限；行内标红并说明原因，有冲突不允许提交
- **分块执行** —— 每块 200 条，带进度、可取消；撤销仅本次会话有效，循环依赖（A→B、B→A、A→B→C）自动借临时名中转
- **改完不漏** —— 缩略图、媒体索引、最近打开、搜索索引同步更新

### 还有

- **集合 · 标签 · 视图** —— 项目归类、折叠浏览、按标签过滤、卡片墙 / 表格视图、失效项目一键重新定位
- **工作台总览** —— KPI、需要关注的项目、聚合语言构成、跨项目最近提交
- **文档与架构图** —— Markdown 自动发现与渲染、外部文档挂载、架构图目录内 HTML / 图片 / 文本分栏预览（独立只读端口 + iframe 沙箱）
- **主题** —— 浅色 / 深色 / 电红发光 / 赛博朋克 / 极简手绘 / 跟随系统，标题栏同步
- **桌面版** —— Electron + NSIS 安装包，服务端进程内运行，原生文件对话框，内置检查更新

## 界面

工作台总览（浅色默认）：KPI、聚合语言构成、集合与「最后打开」时间：

![工作台总览](docs/images/overview.png)

文件浏览与编辑（电红色发光主题）：懒加载文件树、CodeMirror 6、标签与备注：

![项目文件](docs/images/project-files.png)

Git：工作区状态与提交历史（不做 push/pull，不存储凭据）：

![Git 历史](docs/images/git-history.png)

批量重命名：目录里的条目一次性列出，规则生成新名、扩展名固定在右侧、冲突行内标红；确认前不动磁盘：

![批量重命名](docs/images/batch-rename.png)

「动态」页：每轮改动按 burst 归组，来源徽标直接标出 **agent**（紫）/ 本应用 / 外部，
右侧看当前内容或与基线的差异——AI 改了什么，一眼看完：

![agent 改动一览](docs/images/agent-changes.png)

命令面板（Ctrl+K）：项目 / 文件 / 内容三档搜索，FTS5 中文友好，命中高亮：

![命令面板](docs/images/command-palette.png)

## 下载

从 [Releases](../../releases) 下载 `ttFolio-Setup-x.y.z.exe`。

- Windows 10/11 x64，无需 Node.js 或其他运行环境
- 安装目录自定义（支持中文路径），无需管理员权限
- 数据保存在 `%APPDATA%\ttFolio\`，卸载不删数据
- 安装包未签名：SmartScreen 提示时选择「更多信息 → 仍要运行」；首次启动可能被杀软全量扫描（约 1 分钟），二次启动 4 秒内

## 从源码运行

需要 Node.js ≥ 22。Git 可选（缺失时 Git 页签不可用，其余正常）。

```bash
npm install
npm run dev        # 后端 127.0.0.1:7717 + 前端 localhost:5173
```

| 命令                | 说明                                              |
| ------------------- | ------------------------------------------------- |
| `npm run dev`       | 开发模式（Vite + Fastify 热重载）                 |
| `npm run typecheck` | TypeScript 严格检查（shared / server / web 三包） |
| `npm run lint`      | ESLint，0 警告容忍                                |
| `npm run test`      | Vitest 单元与集成测试（真实 SQLite / git 夹具）   |
| `npm run build`     | 生产构建                                          |
| `npm run dist:win`  | 打包 Windows 安装包（含产物自检）                 |

> 打包后本机 `node_modules` 中的 better-sqlite3 为 Electron ABI，继续开发前先 `npm rebuild better-sqlite3`。

## 反馈

欢迎提交 [Issue](../../issues) 反馈问题与建议。

## 许可证

[MIT](LICENSE) © TT-Tao178
