# ttFolio 代码地图（CODEMAP）

「想改某个东西，该去哪个文件？」本文按任务组织入口。先读 [技术文档](technical.md) 了解整体架构会更顺畅。

## 1. 目录速览

```text
ttfolio/
├─ packages/shared/src/        契约层（仅依赖 zod）
│  ├─ types.ts                 前后端共用的数据结构
│  ├─ schemas.ts               zod 入参校验（前后端共用）
│  ├─ errors.ts                错误码枚举
│  ├─ constants.ts             常量与 SETTING_KEYS（设置项键名）
│  ├─ media.ts / semver.ts     媒体与语义化版本工具
│  └─ customViews.ts           自定义视图规则
├─ packages/server/src/
│  ├─ index.ts                 启动入口；version 常量
│  ├─ app.ts                   Fastify 装配、鉴权、CSP、路由注册
│  ├─ config.ts / context.ts   数据目录、端口、token；应用上下文
│  ├─ routes/                  17 个业务域 + helpers.ts
│  ├─ core/                    34 个核心能力模块（含 analyzer/、plugins/ 子目录）
│  ├─ db/                      index、sql、repo/*（全部 SQL 出口）、migrate、repair
│  ├─ migrations/              0001~0021 只增不改的 SQL 迁移
│  ├─ static/                  userContent.ts 只读内容端口、range.ts
│  └─ cli/                     migrate-cli、doctor
├─ packages/web/src/
│  ├─ app/                     应用外壳、标签与会话 store、SSE、tabRoutes
│  ├─ components/              通用 UI 组件（侧栏、标签栏、详情面板等）
│  ├─ features/                21 个功能域（见下表）
│  ├─ lib/                     api.ts、contentTicket.ts、格式化与工具
│  ├─ theme/                   tokens.ts（唯一颜色来源）、base.css、codemirror.ts
│  └─ hooks/
├─ electron/                   main.cjs、preload.cjs、embed-host.cjs
├─ installer/                  NSIS 安装器
├─ scripts/                    开发 / 构建 / 打包 / 校验脚本
├─ tests/e2e/                  Playwright 用例与 helpers
└─ docs/                       对外文档（本目录）
```

## 2. 改 X 去哪

### 界面与交互

| 我想改…… | 入口文件 |
| --------- | -------- |
| 应用外壳 / 标签页结构 | `packages/web/src/app/App.tsx`、`TabContent.tsx`、`tabRoutes.ts` |
| 标签会话状态、最近关闭、布局恢复 | `packages/web/src/app/store.ts`、`useCloseTab.ts` |
| SSE 订阅与推送处理 | `packages/web/src/app/sse.ts`；服务端 `packages/server/src/routes/events.ts`、`core/sse.ts` |
| 侧栏导航与项目树 | `packages/web/src/components/Sidebar.tsx`、`components/sidebar/SidebarHelpers.tsx` |
| 工作台总览 / 卡片墙 / 集合与视图 | `packages/web/src/features/workbench/`（`Dashboard.tsx`、`Workbench.tsx`、`StatsView.tsx` 等） |
| 文件树与编辑器 | `packages/web/src/features/files/`（`FilesTab.tsx`、`EditorPane.tsx`、`treeCache.ts`、`viewerDispatch.ts`） |
| 图片 / PDF / Office 预览 | `features/files/ImagePreview.tsx`、`features/docs/MarkdownPreview.tsx`、`OfficePreview.tsx` |
| 主题配色 / 新增主题 | `packages/web/src/theme/tokens.ts`（唯一入口）、`theme/base.css`、`theme/codemirror.ts` |
| 命令面板与快捷键 | `packages/web/src/features/command/registry.ts`、`features/search/CommandPalette.tsx` |
| 设置页各分区 | `packages/web/src/features/settings/SettingsPage.tsx`、`sections.ts` |
| 引导与首次使用 | `packages/web/src/features/onboarding/OnboardingTour.tsx` |
| 个人资料 / 头像 | `features/profile/`；服务端 `routes/profile.ts`、`core/projectAvatar.ts` |

### 核心能力

| 我想改…… | 入口文件 |
| --------- | -------- |
| 路径安全规则 | `packages/server/src/core/pathGuard.ts`（及 `pathGuard.test.ts`） |
| 写文件 / 编码识别 / 换行保持 | `packages/server/src/core/fsx.ts`；冲突判断在 `routes/fs.ts` |
| 文件操作（复制 / 移动 / 删除进回收站） | `routes/fs.ts`、`core/trash.ts`、`core/fstask.ts` |
| 项目登记与语言分析 | `routes/projects.ts`、`core/analyzer/`（`languages.ts`、`techStack.ts`、`typeDetect.ts`） |
| 父目录批量扫描登记 | `routes/scan.ts`、`core/scanner.ts`、`core/ignore.ts` |
| 搜索与内容索引 | `routes/search.ts`、`core/search.ts`；前端 `features/search/` |
| 动态页（改动归组 / 来源徽标） | `routes/changes.ts`、`core/changes.ts`、`core/changeSource.ts`；前端 `features/activity/` |
| 文件监听与缓存失效 | `core/watcher.ts`、`core/gitfs.ts`；前端 `features/files/treeCache.ts` |
| 批量重命名规则 / 冲突预检 / 执行 | `core/renameBatch.ts`、`core/renameSideEffects.ts`；前端 `features/rename/` |
| 媒体索引 / 缩略图 / 主色 / 感知哈希 | `core/media.ts`、`core/thumbs.ts`；前端 `features/media/`（`Lightbox.tsx`、`thumbGen.ts`、`mediaDerivative.ts`） |
| Git 操作 | `routes/git.ts`、`core/git.ts`；前端 `features/git/` |
| 文档发现、挂载与预览 | `routes/docs.ts`、`db/repo/docsRepo.ts`；前端 `features/docs/` |
| 架构图登记与只读沙箱 | `routes/archives.ts`、`core/snapshots.ts`、`static/userContent.ts`；前端 `features/archives/` |
| 终端与路径点击跳转 | 前端 `features/terminal/`（`TerminalPanel.tsx`、`terminalLinks.ts`）；桌面 PTY 在 `electron/main.cjs` |
| 窗口寄宿 | `electron/embed-host.cjs`、`electron/main.cjs`；前端 `features/embed/`（`EmbedPanel.tsx`、`useNativeOverlayGuard.ts`） |
| 插件系统 | `core/plugins/`（`host.ts`、`manifest.ts`、`registry.ts`、`sandboxRunner.ts`）、`routes/plugins.ts`；前端 `features/plugins/` |
| 备份、恢复与数据导出 | `routes/system.ts`、`core/backup.ts`、`features/settings/SettingsTransfer.tsx` |
| 检查更新 | `features/settings/UpdateCheck.tsx`、`electron/main.cjs`（桌面端） |

### 数据与契约

| 我想改…… | 入口文件 |
| --------- | -------- |
| 新增 / 修改数据表 | `packages/server/src/migrations/` 新增下一个编号的 `.sql`；同步 `db/rowTypes.ts` 与对应 `db/repo/*` |
| 新增 / 修改 SQL 查询 | 只写在 `packages/server/src/db/repo/` 对应 repo 中，路由与 core 不直接拼 SQL |
| 新增错误码 | `packages/shared/src/errors.ts`；服务端抛出 `core/errors.ts` 的 `AppError`，HTTP 状态映射在 `defaultHttpStatus` |
| 新增设置项 | `packages/shared/src/constants.ts` 的 `SETTING_KEYS`；读取走 `db/repo/metaRepo.ts` |
| 修改接口入参校验 | `packages/shared/src/schemas.ts`（zod），前后端共用 |
| 修改接口响应信封 | 服务端 `routes/helpers.ts`；前端 `packages/web/src/lib/api.ts` |
| 修改鉴权 / 端口 / 能力票 | `packages/server/src/app.ts`、`config.ts`、`core/contentToken.ts`、`static/userContent.ts` |

### 工程与发布

| 我想改…… | 入口文件 |
| --------- | -------- |
| 开发启动流程 | `scripts/dev.mjs` |
| 构建 / 打包 / 安装器 | `scripts/dist-win.mjs`、`scripts/build-server.mjs`、`electron-builder.yml`、`installer/` |
| better-sqlite3 ABI 切换 | `scripts/check-abi.mjs`（`npm run abi:node` / `abi:electron`） |
| 静态门禁规则 | `scripts/verify.mjs`、`eslint.config.mjs` |
| CI 流程 | `.github/workflows/ci.yml` |
| Release 自动分类 | `.github/release.yml`；正文模板见 `docs/release-notes-template.md` |

## 3. 关键不变量（改代码时不要破坏）

1. **用户路径必须过 `pathGuard`**：禁止在业务代码里用 `startsWith` 判断路径包含；`scripts/verify.mjs` 与 ESLint 会检查。
2. **写用户文件用 `core/fsx.ts` 的原子写**：同目录临时文件 → fsync → rename；保存前必须比对基线 `{ mtime, size, sha256 }`，冲突返回 409，由用户三选一（对比 / 覆盖 / 放弃）。
3. **删除只进回收站**：不直接删除用户文件；恢复要回到原路径。
4. **派生数据只写数据目录**：缩略图、索引、备份、回收站、头像等绝不写进项目目录。
5. **只读内容端口零写入口**：`static/userContent.ts` 只提供 GET/HEAD 读取，写操作只走主服务。
6. **迁移只增不改**：已发布的 `migrations/00XX_*.sql` 不得修改，只能追加新编号。
7. **`shared` 只依赖 zod**：不依赖 server / web，也不引入其他运行期依赖。
8. **主题颜色单点**：十六进制颜色只允许出现在 `packages/web/src/theme/tokens.ts`（CodeMirror 主题与语法高亮色为例外）；`verify.mjs` 会机械检查。
9. **错误码契约**：新增错误语义先加 `ErrorCode`，不要在路由里抛裸 Error 字符串。
10. **鉴权头**：`x-ttfolio-token` 只用于主服务；`x-ttfolio-ctoken` 只用于只读内容端口；agent 写操作必须携带 `x-ttfolio-actor`。

## 4. 新增一个后端接口的步骤

1. 在 `packages/shared/src/schemas.ts` 定义入参 schema（至少校验 id 与路径类字段）。
2. 如需新表 / 新列：在 `packages/server/src/migrations/` 追加新编号 SQL，并在对应 `db/repo/*` 加查询函数。
3. 在 `packages/server/src/routes/<域>.ts` 注册路由：解析参数 → 路径过 `pathGuard` → 调 core / repo → 返回数据（由 `helpers.ts` 包成统一信封）。
4. 需要新错误语义时在 `shared/errors.ts` 增加错误码。
5. 在 `packages/server/src/*.test.ts` 或 `integration-*.test.ts` 补测试（使用真实 SQLite 夹具）。
6. 前端在 `packages/web/src/lib/api.ts` 或对应 feature 中调用；`npm run typecheck && npm run lint && npm run test` 全部通过。

## 5. 新增一个前端功能的步骤

1. 在 `packages/web/src/features/<name>/` 新建功能目录，入口组件在 `app/tabRoutes.ts` 或标签页注册表挂载。
2. 颜色、圆角、阴影一律引用 `theme/tokens.ts` 导出的 token 或 CSS 变量，不写死 hex。
3. 请求统一走 `lib/api.ts`（自动带 `x-ttfolio-token`）；读取项目原文 / 缩略图走 `lib/contentTicket.ts` 获取的能力票。
4. 需要命令面板入口时在 `features/command/registry.ts` 注册命令。
5. 纯函数尽量抽到 `*Helpers.ts` 并配套 `*.test.ts`（Vitest）。

## 6. 测试放哪

| 类型 | 位置 | 运行 |
| ---- | ---- | ---- |
| 共享契约 | `packages/shared/src/*.test.ts` | `npm run test` |
| 服务端单元 | `packages/server/src/core/*.test.ts`、`src/*.test.ts` | `npm run test` |
| 服务端集成 | `packages/server/src/integration-*.test.ts` | `npm run test` |
| 数据库迁移 / 修复 | `packages/server/src/db/repair.test.ts`、`db/repo/*.test.ts` | `npm run test` |
| 前端纯逻辑 | `packages/web/src/**/*.test.ts` | `npm run test` |
| 端到端 | `tests/e2e/*.spec.ts` | `npm run test:e2e` |

## 7. 本地排查小抄

- 启动后看数据目录 `runtime.json` 可知实际端口；日志在 `%APPDATA%\ttFolio\logs\`。
- 环境异常先跑 `npm run doctor`；ABI 报错跑 `npm run abi:node`。
- 直接启动服务端：`npm run start`；开发模式：`npm run dev`。
- 修改后至少跑：`npm run verify`、`npm run typecheck`、`npm run lint`、`npm run test`。