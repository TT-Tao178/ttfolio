# 贡献指南

感谢关注 ttFolio。当前仓库为个人维护节奏，但欢迎 Issue 与 PR。

## 环境

- Node.js ≥ 22（以 Node 24 验证）
- Git 可选（缺失时 Git 页签不可用，其余正常）
- Windows 10/11（桌面版打包仅支持 Windows；源码模式理论上跨平台）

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

提交前请通过全部本地门禁（本项目无 CI，门禁靠自觉执行）：

| 命令                   | 要求                         |
| ---------------------- | ---------------------------- |
| `npm run typecheck`    | 零错误                       |
| `npm run lint`         | 零警告（`--max-warnings 0`） |
| `npm test`             | 全部通过                     |
| `npm run format:check` | 通过                         |

## 提交规范

遵循 [Conventional Commits](https://www.conventionalcommits.org/zh-hans/)，正文用中文说明三件事：

1. **为什么**改（背景/问题）；
2. **影响面**（动了哪些模块、可能波及什么）；
3. **验证**（跑了什么门禁/手测了什么）。

```
feat(web): 一句话标题（祈使句，不加句号）

为什么：…
影响面：…
验证：…

Refs: 相关 issue 或提交
```

`feat` / `fix` / `refactor` / `docs` / `chore` / `test` / `style` 类型；一次提交只做一件事。

提交信息中**不要出现本机真实路径、用户名、网络环境细节**——本仓库公开，
提交历史永久可见（示例路径一律用 `D:\demo\...` 占位形式）。

## PR 要求

- 门禁四项全绿；
- 说明手测内容（本项目无 e2e 门禁，界面行为靠人工验证）；
- 涉及数据库时：迁移只增不改，升级路径必须经过自动快照；
- 涉及文件访问时：必须走既有 PathGuard，禁止绕过。

## GitHub Release 页规范

发版（tag 打在版本提交上、`main` 与 tag 均已推送）之后，用仓库自带脚本创建或更新
Release 页（幂等：该 tag 已有 Release 则更新）：

```bash
https_proxy=http://127.0.0.1:7897 node scripts/create-release.mjs 0.4.7 "文件树多选 / 图片右栏预览"
```

- **标题**：`v<版本> · 要点一 / 要点二`——要点从该版 CHANGELOG 条目提炼（用户视角
  的功能名，不用内部任务号）。
- **正文**：脚本自动取仓库 `CHANGELOG.md` 对应版本小节并重排——去掉「版本（日期）」
  头行、`###` 小节升 `##`、把 CHANGELOG 的排版硬换行合并成整行。**不要手写正文、
  不要用复制旧脚本改版本号的方式生成**（曾因 sed 匹配不到转义文本导致 v0.4.5~
  v0.4.7 正文串版为 0.4.4 内容，第 73 轮修复并立此规范）。
- **对外文字红线**：标题与正文不得出现本机真实路径、用户名、网络环境细节（示例一律
  `D:\demo\...` 占位）；禁止提「赞助 / 收款码」；**不出现内部任务管理词汇**——任务
  编号（T-xxx）、任务书 / 工单 / 规划批次 / 收尾批次等只属于内部台账，发布页只讲
  用户可感知的功能与行为（产品功能描述中的普通词如「按批次分组」不在此列）。
- **资产**：上传域受限时安装包由维护者浏览器手动拖传，文件名与 tag 一一对应，
  对照 `dist-electron/上传资产对照.md`。

## 已知边界

push/pull、多用户、云同步、IDE 能力等属于明确不做范围，相关 PR 不会被接受；改动前先开 Issue 对齐方向。
