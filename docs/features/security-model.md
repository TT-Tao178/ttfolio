# 安全模型

ttFolio 是**本地单机**应用：它读写你硬盘上的真实文件，所以安全设计的核心不是「防互联网攻击」，而是**不让本机上的网页、误操作或越界路径碰到你项目目录之外的文件**。本文说明各道边界与已知取舍；漏洞报告方式见 [SECURITY.md](../../SECURITY.md)。

## 威胁模型

**在防护范围内：**

- 浏览器里的恶意网页试图通过本地端口读写你的文件；
- 路径穿越、UNC 路径、ADS 备用数据流、符号链接逃逸、Windows 保留名与非法路径段；
- 应用自身被诱导去读写登记项目范围之外的路径；
- 凭据（GitHub Token）在日志、前端产物或命令行参数中泄露；
- 派生数据污染项目目录。

**不在防护范围内（既定取舍）：**

- 与你同一 Windows 用户权限的其他本机进程直接读取 `%APPDATA%\ttFolio\`；
- 你主动登记恶意目录后触发的本地文件行为；
- 未签名安装包触发的 SmartScreen / 杀毒提示（属已知限制）；
- 多用户隔离、账号体系与多租户（本应用是单用户本地模型）。

## 1. 只监听本机 + 请求校验

- 主服务与只读内容端口都只监听 `127.0.0.1`。
- 服务端校验 `Host` 头必须是 `127.0.0.1:<port>` / `localhost:<port>` / `[::1]:<port>`，并校验 `Origin`，防止 DNS 重绑定与跨站请求。
- 主服务接口需要 `x-ttfolio-token`（首次启动生成，随机持久化在数据目录；桌面版经 DPAPI 保护）。没有 token 不能调用任何业务接口。
- 运行期除用户显式触发的操作（检查更新、Git、打开资源管理器等）外不出网；无遥测。

## 2. 路径只有一个关口：PathGuard

所有涉及用户路径的操作都必须经过 `packages/server/src/core/pathGuard.ts`，没有旁路。校验链：

1. `path.resolve` 规范化；
2. 拒绝危险写法：Windows 保留名（`CON`、`NUL`、`COM1` 等，含带扩展名形式）、ADS（冒号备用数据流）、UNC 路径（`\\server\share`）、以点或空格结尾的路径段、非法字符；
3. 对真实路径做 `realpath`，解析符号链接 / 目录联接；
4. 用 `path.relative` 判断是否落在白名单内——**白名单根只有三类**：被登记的项目目录、该项目的文档挂载目录、该项目的架构图目录。

硬性约束：

- 禁止用字符串 `startsWith` 判断包含关系（可被 `C:\proj-evil` 这类前缀绕过）；`scripts/verify.mjs` 与 ESLint 做机械检查。
- 新建场景下目标还不存在，逐级向上寻找已存在的父目录做 `realpath` 后再判定。
- 文件名另经 `assertSafeName` 校验（批量重命名预检与此保持一致）。

## 3. 只读内容端口与项目级能力票

原始文件、缩略图与架构图页面走独立端口（主端口 `+100`），与主服务进程分离、**零写入口**：

- `/raw`：项目文件原文，支持 Range（音视频拖进度），带 `X-Content-Type-Options: nosniff`，无扩展名文件按文件头嗅探 MIME；
- `/thumbs`：只接受数据目录缩略图白名单文件名（`sha1@[gp].webp` 或旧版 `sha1.png`）；
- `/arch`：架构图沙箱页面。

鉴权使用 `x-ttfolio-ctoken`：由主服务按项目与用途签发的只读能力票。**主 token 不能直接读项目文件**，必须换取限定范围的能力票。用户内容页面使用独立 CSP，禁止脚本外发与表单提交。

## 4. 前端与渲染隔离

- 主文档 CSP 使用 nonce（`script-src 'self' 'nonce-…'`），注入的内联脚本与 `javascript:` 链接被拦截；`object-src 'none'`、`base-uri 'none'`、`form-action 'none'`、`frame-ancestors 'none'`。
- 保留 `'unsafe-eval'` 与图片外链是经过权衡的取舍：文档预览库依赖前者，Markdown 外链图片依赖后者。
- 架构图等用户内容在 iframe 沙箱中展示，宿主页面与用户内容隔离。
- Electron 渲染进程通过 `preload.cjs` 的 `contextBridge` 使用受控桌面能力，不直接接触 Node。

## 5. 文件写入、删除与派生数据

- **原子写**：写用户文件使用同目录临时文件 + fsync + rename；保存前比对 `{ mtime, size, sha256 }` 基线，冲突返回 409，由用户选择对比 / 覆盖 / 放弃。
- **删除即回收站**：删除只移动到应用数据目录的 `trash/`，可恢复到原路径。
- **派生数据隔离**：索引库、缩略图、备份、回收站、快照、头像只写 `%APPDATA%\ttFolio\`，绝不写项目目录。
- **快照与缩略图**有配额与过期策略（快照每项目 1GB / 30 天；缩略图全库 2GB LRU）。

## 6. 凭据保护

- GitHub Token 经 Windows DPAPI（CurrentUser 作用域）加密后存放在应用数据目录，不写日志、不进前端产物；旧版本遗留的明文设置会在启动时自动迁移。
- 加解密通过 PowerShell 读取 stdin 传递秘密，不出现在进程命令行参数中。

## 7. Agent 通道与身份

- Agent 的写操作不新增写接口，而是携带主 token 与 `x-ttfolio-actor` 头调用既有业务接口；服务端用 `AsyncLocalStorage` 把该请求链路中的审计与变更来源记为 agent 身份。
- `x-ttfolio-actor` 是**身份标注**，不是额外的鉴权边界：能拿到主 token 的本机调用方本来就被信任。它的作用是在动态页与审计中区分「agent 改的」和「本应用改的」。

## 8. 数据库与迁移

- 已发布的迁移只增不改；启动时做完整性与结构体检，只有真正损坏的库才会改名保留并重建，避免静默丢数据。
- 数据库查询统一收口在 `db/repo/*`，避免路由层拼接 SQL。

## 报告漏洞

请通过仓库的 GitHub 私有安全通告（Security → Report a vulnerability）私下报告，不要在公开 Issue 中披露细节。只有最新 Release 对应的版本接受安全修复；项目为个人维护，响应以尽力而为为准。

相关源码：`packages/server/src/core/pathGuard.ts`、`core/contentToken.ts`、`core/tokenCipher.ts`、`core/actor.ts`、`static/userContent.ts`、`app.ts`；设计取舍见 [技术文档](../technical.md)。