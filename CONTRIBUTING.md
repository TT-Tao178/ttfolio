# 贡献指南

感谢关注 ttFolio。当前为个人维护节奏，欢迎 Issue 与 PR。

## 环境

- Node.js ≥ 22（以 Node 24 验证）
- Git 可选（缺失时 Git 页签不可用，其余功能正常）
- Windows 10/11（桌面版打包仅支持 Windows；源码模式理论上可跨平台）

## 目录与命名

代码按"谁负责"分三包：`packages/shared`（契约）、`packages/server`（Fastify 服务）、`packages/web`（React SPA）与 `electron/`（桌面外壳）。业务能力按域放，不按技术类型横切：

| 要加的东西                 | 位置                                        | 例子                          |
| -------------------------- | ------------------------------------------- | ----------------------------- |
| 页面 / 业务块              | `packages/web/src/features/<域>/`           | `rename/RenamePage.tsx`       |
| 通用组件                   | `packages/web/src/components/`              | `TabBar.tsx`                  |
| 前端工具 / 钩子            | `packages/web/src/lib/`、`hooks/`           | `format.ts`、`usePaneSize.ts` |
| HTTP 接口                  | `packages/server/src/routes/<域>.ts`        | `fs.ts`                       |
| 业务能力（无 IO 依赖优先） | `packages/server/src/core/`                 | `renameBatch.ts`              |
| 数据访问                   | `packages/server/src/db/repo/`              | `projectsRepo.ts`             |
| 表结构变更                 | `packages/server/src/migrations/00XX_*.sql` | `0018_media_derivative.sql`   |
| 单测                       | 与被测文件**同目录**                        | `fsx.test.ts`                 |
| 端到端                     | `tests/e2e/<场景>.spec.ts`                  | `sidebar.spec.ts`             |

三条硬规则：

1. **组件 PascalCase**（`TabBar.tsx`、`SidebarHelpers.tsx`）；**模块 / 钩子 camelCase**（`format.ts`、`useDark.ts`）。
2. **测试与被测同名同目录**，后缀 `.test.ts`；e2e 用 kebab-case `.spec.ts`。
3. **构建产物不进仓库**：`app/`（服务端 bundle）、`dist-electron*/`、`dist-installer/`、`test-results/` 均已被 `.gitignore` 覆盖，不要手动提交，也不要往里写源码。

> `app/` 不是源码目录，是打包时生成的服务端 bundle；改代码请改 `packages/server/src/`。

## 提交什么

**不要提交**：依赖、构建产物、数据库与运行数据、日志、密钥、内部过程文档、真实用户文件、大于 5 MB 的非必要二进制。

**提交前自检**：

```bash
# 1) 有没有产物 / 数据 / 日志被误加
git ls-files | grep -Ei "\.log$|\.db($|-)|\.exe$|(^|/)node_modules/|^app/|^dist-electron" || echo "干净"

# 2) 有没有本机路径、用户名、疑似密钥（排除本文件）
git grep -nE 'C:\\Users\\[^\\]+|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}' -- . ':!CONTRIBUTING.md' || echo "无本机路径 / 疑似密钥"

# 3) 这次加了什么、有多大
git diff --cached --stat
```

## 开发流程

```bash
npm install
npm run dev        # 后端 127.0.0.1:7717 + 前端 localhost:5173
```

### 原生模块 ABI（打包的人一定要看）

`better-sqlite3` 是 C++ 编译的 `.node`，只能匹配一个 `NODE_MODULE_VERSION`：

| 运行时      | ABI |
| ----------- | --- |
| Node 22     | 127 |
| Electron 44 | 149 |

磁盘上只有一份文件，**谁最后编译就归谁**：`npm rebuild` 归 Node，`electron-rebuild` 归 Electron。
跑错宿主的报错是「was compiled against a different Node.js version」，看起来像库损坏，
其实是 ABI 不匹配，**不要去删数据库**。

```bash
node scripts/check-abi.mjs --fix                  # 修复到当前 Node
node scripts/check-abi.mjs --for=electron --fix   # 修复到 Electron（打包前）
```

`predev` / `pretest` / `pretest:e2e` 已自动挂上检查（不匹配就重编）；`npm run dist:win`
在 `electron-rebuild` 之后会**真的用 Electron 打开一次内存库**做断言，不过就立即中止，
不会把坏包打出来。

### 本地门禁

push / PR 时 CI 会跑前四项；e2e 需要在本地或手动触发 CI 运行。

| 命令                   | 要求                         |
| ---------------------- | ---------------------------- |
| `npm run typecheck`    | 零错误                       |
| `npm run lint`         | 零警告（`--max-warnings 0`） |
| `npm test`             | 全部通过                     |
| `npm run format:check` | 通过                         |
| `npm run test:e2e`     | Playwright 端到端（手动）    |

## 提交规范

遵循 [Conventional Commits](https://www.conventionalcommits.org/zh-hans/)，正文用中文说明三件事：

1. **为什么**改（背景 / 问题）；
2. **影响面**（动了哪些模块、可能波及什么）；
3. **验证**（跑了什么门禁 / 手测了什么）。

```
feat(web): 一句话标题（祈使句，不加句号）

为什么：…
影响面：…
验证：…

Refs: 相关 issue 或提交
```

`feat` / `fix` / `refactor` / `docs` / `chore` / `test` / `style` 类型；一次提交只做一件事。

提交信息中**不要出现本机真实路径、用户名、网络环境细节**——仓库公开，提交历史永久可见（示例路径一律用 `D:\demo\...` 占位）。

## AI 工具与提交责任

本项目**不禁止**使用 AI 编程助手、代码生成或审查工具，但使用它们不会降低对提交质量的要求：

1. **提交者负全责**：每一条提交的最终责任都在提交者本人。提交前必须亲自读懂改动、确认符合仓库约定，并在本地跑过门禁；不能以「这是 AI 写的」作为免责或跳过验证的理由。
2. **允许 AI，要求人工验证**：AI 生成的代码必须由你逐段审查、理解并验证（单测、手测或 e2e），PR 描述里请写明你验证了什么。无法解释其行为的改动不要提交。
3. **不接受自动化 PR**：由 AI Agent 自动提交、批量生成、未经人工审阅与验证的 PR 会被直接关闭；请先开 Issue 对齐方向。
4. **提交身份以本人为主，AI 协作者署名仅限维护者**：提交的作者与提交者须为贡献者本人；外部 PR 仍不接受 AI 工具的署名、生成标记或自动化提交。维护者本人的提交可按需在提交信息末尾追加 `Co-Authored-By:` 页脚，为协作过的 AI 助手署名（GitHub 贡献者名单会据此展示对应账号），但这不改变「提交者对内容负全责」的要求。
5. **不提交过程噪声**：AI 会话链接、提示词草稿、内部任务编号、过程记录不进入代码、提交信息、Issue 或 PR。
6. **同样适用于维护者**：维护者使用 AI 工具辅助生成的文件同样需要逐项核对事实与链接，再提交。

## PR 要求

- 门禁四项全绿；
- 说明手测内容（界面行为尽量附截图或录屏）；
- 涉及数据库时：迁移只增不改，升级路径必须经过自动快照；
- 涉及文件访问时：必须走既有 PathGuard，禁止绕过。

## 维护者发布流程

1. 同步更新版本号（`package.json`、`package-lock.json`、`packages/server/src/index.ts`），并在 `CHANGELOG.md` 顶部新增该版本小节；
2. 跑完本地门禁（typecheck / lint / test / e2e）；
3. `npm run build && npm run build:server`；
4. `node scripts/check-abi.mjs --for=electron --fix`（切到 Electron ABI）；
5. `npx electron-builder --win nsis -c.directories.output=dist-electron`；
6. 对产物做真实启动冒烟：`VERIFY_DIST=dist-electron/win-unpacked node scripts/verify-dist-electron.mjs`；
7. 提交版本记录 → `git tag -a vX.Y.Z -m "要点"` → 推送 `main` 与 tag；
8. `node scripts/create-release.mjs X.Y.Z "要点一 · 要点二" [--body-file <按模板写好的正文.md>]` 创建 / 更新 Release 页（脚本会把仓库横幅置顶到本版本，并自动移除其它旧版本正文里的横幅——横幅只属于最新版本），上传 `exe`、`.blockmap`、`latest.yml`，再运行 `node scripts/verify-release.mjs X.Y.Z` 确认资产可下载；
9. `npm rebuild better-sqlite3` 恢复 Node ABI，再继续本地开发。

Release 页只写用户可感知的变更，不写内部任务编号或过程记录；正文结构、正反例与发布前检查清单按 [docs/release-notes-template.md](docs/release-notes-template.md) 执行。Release 正文第一行的仓库横幅只挂在最新版本上：发新版时旧版本正文里的横幅必须去掉（`create-release.mjs` 自动处理，手工编辑时也要遵守）。

## 已知边界

Git push/pull、多用户、云同步、AI 内容生成、IDE 能力等属于明确不做范围，相关 PR 不会被接受；改动前先开 Issue 对齐方向。