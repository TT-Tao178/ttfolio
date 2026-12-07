# ttFolio 项目文档

> 面向：接手维护的开发者、需要快速建立全局印象的人。
> 深入约束（C-01~C-62）与历史决策请看 `docs/internal/PROJECT-CONTEXT.md`、`docs/internal/DECISIONS.md`，
> 本文只讲**它是什么、怎么运转、怎么改、怎么发**。

## 1. 这是什么

本地项目文件管理台。把硬盘上的项目文件夹登记进来，在一个界面里看文件、翻图片素材、批量改名，
也给「边跟 AI 聊边改代码」的小项目留了工位（终端、窗口寄宿、变更流水）。

四个主场景：

| 场景               | 主要能力                                                             |
| ------------------ | -------------------------------------------------------------------- |
| 本地项目文件管理   | 登记与分析、文件树浏览与编辑、右键操作、三级搜索                     |
| vibe coding 小项目 | 集成终端、窗口寄宿、变更流水（agent / 本应用 / 外部）、Git、会话恢复 |
| 图片与素材管理     | 媒体库、两级缩略图、主色筛选、感知哈希找相似、只读安全               |
| 文件批量重命名     | 整表编辑、规则条、九类冲突预检、分块执行、会话内撤销                 |

当前版本 **0.7.3**。

## 2. 运行形态

两种形态，同一套代码：

```
安装版（Electron）                     源码版（npm start）
┌──────────────────────────┐         ┌──────────────────────────┐
│ 主进程 electron/main.cjs  │         │ tsx 直跑 TS 源            │
│  · 进程内跑 Fastify 服务端 │         │  · 同样跑 Fastify         │
│  · 原生对话框桥 / 终端 pty │         │  · 无原生能力，如实降级    │
│  · BrowserWindow 载前端    │         │  · 浏览器打开 127.0.0.1    │
└──────────────────────────┘         └──────────────────────────┘
```

- 主服务监听 `127.0.0.1:<port>`，**用户内容只读端口 = port + 100**（图片/音视频/原始文件走这里，支持 Range）
- 数据目录 `%APPDATA%\ttFolio\`（`library.db`、`thumbs/`、`trash/`、`backups/`、`logs/`）
- 卸载不删数据；数据库损坏有自愈（只对"文件不是库"这类错误改名另存）

## 3. 架构

```
React (packages/web)
   │  HTTP /api/*  ·  SSE /api/events ·  只读内容端口 /raw /thumbs
   ▼
Fastify (packages/server)
   ├─ routes/   参数校验(zod) → 守卫(pathGuard) → 业务 → 统一信封 {ok,data}|{ok:false,error}
   ├─ core/     纯能力：fsx(原子写/编码) git trash search watcher tasks analyzer sse…
   ├─ db/       repo/* 全部 SQL；migrations/*.sql 只增不改
   └─ static/   userContent.ts 独立只读端口
   ▼
磁盘（真相） + SQLite（索引）
```

依赖方向单向：`web → shared`、`server → shared`，`shared` 不依赖任何包。

## 4. 五条贯穿设计的原则

1. **磁盘是真相**：分析/浏览/搜索零写盘；写用户文件走「同目录临时文件 + fsync + rename」原子替换。
2. **路径只有一个关口**：所有用户路径经 `core/pathGuard.ts`（危险段检查 → realpath → 白名单包含判定），
   白名单根就是被登记的项目目录；`startsWith` 一律禁止（用 `path.relative` 语义）。
3. **删除即回收站**：删除只移动位置，可恢复原路径；跨盘恢复退化为复制。
4. **迁移只增不改**：`db/migrations/00XX_*.sql` 一旦发布不再修改，新增走新编号。
5. **错误码是契约**：`shared/errors.ts` 枚举，前后端共用；新增错误码必须同时改映射。

## 5. 目录与模块

| 路径                           | 职责                              | 说明                                                                          |
| ------------------------------ | --------------------------------- | ----------------------------------------------------------------------------- |
| `packages/shared/src/`         | 类型 / zod schema / 错误码 / 常量 | 前后端唯一契约层                                                              |
| `packages/server/src/routes/`  | HTTP 接口                         | 17 个域：fs / projects / git / docs / media …                                 |
| `packages/server/src/core/`    | 业务能力                          | `pathGuard` `fsx` `git` `trash` `search` `analyzer` `watcher` `sse` `changes` |
| `packages/server/src/db/`      | 存储                              | `repo/*` 收口 SQL，`migrations/` 19 个迁移                                    |
| `packages/web/src/app/`        | 应用装配                          | store / sse / tabRoutes / 设置                                                |
| `packages/web/src/features/`   | 业务域                            | files / rename / git / docs / media / workbench …                             |
| `packages/web/src/components/` | 通用组件                          | TabBar / Sidebar / DomainRail / StatusBar                                     |
| `electron/`                    | 桌面外壳                          | main.cjs / preload.cjs / embed-host.cjs                                       |
| `tests/e2e/`                   | 端到端用例                        | Playwright，8 条                                                              |
| `scripts/`                     | 工程脚本                          | 打包自检 / ABI 守卫 / Release 工具                                            |
| `docs/internal/`               | 内部文档                          | PROGRESS / DECISIONS / KNOWN-GAPS / PROJECT-CONTEXT                           |

命名约定见 `CONTRIBUTING.md`：组件 PascalCase、模块 camelCase、测试与被测同名同目录。

## 6. 三条主要数据流

**打开目录**：`GET /api/fs/tree` → `listEntries`（dirent）+ 必要时 `stat` → 节点树。
条目 > 200 时跳过逐条 stat（`statDeferred`），实现在 `routes/fs.ts`。
前端是模块级会话缓存（`features/files/treeCache.ts`，目录 30 秒 TTL、展开状态跨标签保留），
`fs.changed` 事件 400ms 防抖后重载展开目录。

**编辑保存**：`PUT /api/docs/content` → 版本冲突检查（hash/size/mtime）→ 原子写 → 审计日志
→ 写入变更流水（来源按 actor 推断：本机 `api`、agent `agent`、外部监听 `watcher`）。

**登记与分析**：`POST /api/projects` → 校验（含盘符根目录二次确认）→ 建库记录 → 异步分析
（遍历 + 忽略规则，上限 20 万文件）→ 回填语言/技术栈/Git 摘要 → `project.analyzed` 事件。

## 7. 开发

```bash
npm install
npm run dev          # 前端 dev server + 服务端
npm start            # 只跑服务端（tsx 直跑 TS）
npm test             # 单元 + 集成（vitest，361 条）
npm run typecheck    # 三包类型检查
npm run lint         # eslint + prettier 检查
npm run test:e2e     # Playwright（8 条，会先 check-abi + build）
```

- 原生模块 ABI 会随运行时切换：`node scripts/check-abi.mjs --fix` 自动对齐（Node ↔ Electron）
- e2e 夹具在 `.tmp-test/`（gitignore）；注意**不要删仍在登记中的夹具目录**，否则下次变成「失效项目」

## 8. 测试与 CI

| 层          | 数量 | 位置                     | 何时跑             |
| ----------- | ---- | ------------------------ | ------------------ |
| 单元 / 集成 | 361  | 与被测同目录 `*.test.ts` | 每次 push（CI）    |
| 端到端      | 8    | `tests/e2e/*.spec.ts`    | 本地 / 手动触发 CI |

CI（GitHub Actions，Windows）跑：安装 → ABI 守卫 → 类型 → Lint → 单测（约 132 秒）。
e2e 需下载浏览器，按 `docs/internal/DECISIONS.md` 的决策**不进 push 触发**。

## 9. 发布

```bash
# 1) 版本号（package.json / package-lock.json / server/src/index.ts）
# 2) CHANGELOG.md 写「缺陷修复 / 性能与体验 / 已知上限」
# 3) 打包（临时目录出包，避免杀软锁文件）
node scripts/check-abi.mjs --for=electron --fix
npx electron-builder --win nsis -c.directories.output=dist-electron-073
VERIFY_DIST=dist-electron-073/win-unpacked node scripts/verify-dist-electron.mjs
# 4) 推送 + 标签 + Release 正文
git push origin main && git push origin v0.7.3
https_proxy=http://127.0.0.1:7897 node scripts/create-release.mjs 0.7.3 "要点"
# 5) 上传 exe / blockmap / latest.yml，再体检
https_proxy=http://127.0.0.1:7897 node scripts/verify-release.mjs 0.7.3
# 6) 恢复 Node ABI
npm rebuild better-sqlite3
```

自检脚本会真实启动一次打包产物并请求 health，同时校验包内版本与 `package.json` 一致。

## 10. 文档地图

| 文档                               | 用途                               |
| ---------------------------------- | ---------------------------------- |
| `README.md`                        | 用户视角：能做什么、怎么装         |
| `CONTRIBUTING.md`                  | 目录与命名、提交与 PR              |
| `CHANGELOG.md`                     | 每版变更（修复 / 体验 / 已知上限） |
| `docs/internal/PROJECT-CONTEXT.md` | 交接契约：硬约束、红线、模块边界   |
| `docs/internal/DECISIONS.md`       | 历史决策台账（为什么这么选）       |
| `docs/internal/KNOWN-GAPS.md`      | 有意保留的缺口（**别当 bug 修**）  |
| `docs/internal/PROGRESS.md`        | 逐轮进展与实测结论                 |
| `docs/adr/`                        | 三个关键架构决策的完整推演         |

## 11. 已知上限

- 文件树缓存按项目整体作废，不按路径精确失效；外部改动最多滞后 ~400ms
- 大目录（> 200 条）不返回 size/mtime，需要时按需查 `/api/fs/stat`
- e2e 不在 push 触发里；跨用例共用 `.tmp-test` 数据目录，写用例时要用名字定位而非 `.first()`
- 桌面版与源码版的双 ABI（Node / Electron）需要脚本守卫，忘记切换会报原生模块加载失败
- 打包产物目录 `app/` 是服务端 bundle，不是源码（改代码请改 `packages/`）

## 12. 后续方向

1. 文件树按**路径**精确失效（替换当前的"整项目作废 + 重载展开项"）
2. 侧栏与 FilesTab 深拆（前置：补齐集合/视图交互的 e2e）
3. 单测覆盖率统计，找出无测试的 web 组件
4. 大目录详情按需加载（配合 `statDeferred`）
