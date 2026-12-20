# ttFolio 发布说明模板

本模板用于 GitHub Releases 正文。目标读者是**正在用 ttFolio 的用户**，不是开发者——
先告诉他们「这个版本对你有什么变化」，再附上自动生成的开发者变更列表。

> 维护者发布时复制下面的模板，替换尖括号内容；`docs/release-notes-template.md` 本身不进入发布说明。
> 写好的正文存成临时文件（不入库），用 `node scripts/create-release.mjs <版本> "<要点>" --body-file <文件>`
> 发布，脚本会按下面的规则处理横幅。

## 发布命名约定

| 位置 | 格式 | 示例 |
| ---- | ---- | ---- |
| Tag | `vX.Y.Z` | `v0.8.4` |
| Release 标题 | `ttFolio vX.Y.Z · <一句话主题>` | `ttFolio v0.8.4 · Agent 动态页与窗口寄宿` |
| 安装包 | `ttFolio-Setup-X.Y.Z.exe` | `ttFolio-Setup-0.8.4.exe` |

版本号三处同步：`package.json`、`package-lock.json`、`packages/server/src/index.ts`（`version` 常量），
并在 `CHANGELOG.md` 顶部增加对应章节。

## 横幅只挂在最新版本

- 每个 Release 正文的第一行是仓库横幅（固定地址，alt 写当前版本号）：
  `![ttFolio v<X.Y.Z>](https://raw.githubusercontent.com/TT-Tao178/ttfolio/main/docs/images/banner.svg)`。
- 横幅**只属于当前最新的 Release**：发布新版本时，新版本正文顶部放横幅，同时把之前所有版本
  正文里的横幅行删掉；旧版本页不再显示横幅（也不要换成别的旧图）。
- `scripts/create-release.mjs` 会自动完成这两件事：新建/更新当前版本时强制把横幅置顶，
  并逐个 PATCH 其它 Release 去掉横幅行；手工在网页上改正文时同样要遵守这条。
- 判断一行是否横幅：以 `![ttFolio` 开头、链接指向 `docs/images/banner.svg` 的 raw 直链。

---


## 正文模板

复制以下内容到 Release 正文：

```markdown
![ttFolio v<X.Y.Z>](https://raw.githubusercontent.com/TT-Tao178/ttfolio/main/docs/images/banner.svg)

> [!TIP]
> **下载即用**：Windows 10 / 11 x64，无需安装 Node.js 或其他运行环境。
> 安装包未签名，SmartScreen 提示时选择「更多信息 → 仍要运行」。

## 下载

| 文件 | 说明 |
| ---- | ---- |
| [ttFolio-Setup-<X.Y.Z>.exe](<附件链接>) | Windows 安装包（NSIS），可自定义目录，无需管理员权限 |
| [校验值 SHA256](<附件链接或直接写哈希>) | 下载后可用 `certutil -hashfile ttFolio-Setup-<X.Y.Z>.exe SHA256` 核对 |

- 数据目录：`%APPDATA%\ttFolio\`，升级与卸载默认不删除数据。
- 从旧版本升级：直接覆盖安装即可，首次启动会自动完成数据库迁移。

> [!WARNING]
> 如果你正在使用 <某个受影响的旧版本 / 某项可能受影响的配置>，请先 <注意事项>。

## 更新说明

<用一两句话概括这个版本的主题，用户视角，不写实现细节。>

### 新增

- **<功能名>**：<用户能感知到的一两句话；必要时附图或 GIF。>
- **<功能名>**：<……>

### 改进

- **<模块>**：<以前怎样，现在怎样，用户会感受到什么变化。>
- **<模块>**：<……>

### 修复

- 修复了 <用户可见的问题现象>。
- 修复了 <用户可见的问题现象>。

### 已知问题

- <仍然存在且用户可能遇到的问题，以及临时绕过方式；没有则删掉本节。>

<如果某些改动需要用户操作，例如重新登录、重新登记项目、升级 Node，请在这里用 TIP 单独提示。>

## What's Changed

<粘贴 GitHub 自动生成的 What's Changed 列表；发布前在 .github/release.yml 中配置了分类规则，
也可以在生成后手工按「新增功能 / 缺陷修复 / 文档与工程」整理。>

**Full Changelog**: https://github.com/TT-Tao178/ttfolio/compare/v<上一版本>...v<X.Y.Z>
```

---

## 写法要求

1. **先用户，后技术**：`## 更新说明` 里只说用户能看见的变化；根因、重构、依赖升级等放到 `What's Changed`，不单独展开。
2. **每条可验证**：写「现在支持在动态页对比 Git HEAD 基线」，不写「优化了基线对比体验」。
3. **分类不串**：新增 = 以前没有；改进 = 以前有但更好用/更快；修复 = 以前有明确缺陷。
4. **禁止出现内部信息**：内部台账编号、个人路径、本机端口、调试命令、开发过程抱怨都不要写进发布说明。
5. **有图更好**：涉及界面变化时贴 1 张截图或 GIF；没有图宁可省略，不贴无关图。
6. **已知问题如实写**：临时绕过方式比「敬请期待」有用。
7. **每版都要有**：即使只有修复，也保留 `## 更新说明` 与 `**Full Changelog**` 两段，保持历史一致。
8. **中文为正文主语言**；如需要英文摘要，放在正文最前面，用 `<details>` 折叠。

## 正例与反例

| 反例（不要这样写） | 正例（推荐） |
| ------------------- | ------------ |
| 修复了 pathGuard realpath 在软链接场景下的包含判断 | 修复了项目内存在符号链接时，打开文件偶发被误判为「越界」的问题 |
| 重构了 changeSource 的 burst 归并算法 | 动态页现在会把相邻 30 秒内的连续写入合并为一轮改动，列表更清爽 |
| chore(deps): bump electron from 33 to 34 | （不写进更新说明；由 What's Changed 自动列出） |
| 优化了用户体验 | 批量重命名有冲突时不再允许点「执行」，并会在行内标出原因 |
| 已知问题：随机崩溃（未排查） | 已知问题：同时打开超过 10 个寄宿窗口时，切换标签偶发卡顿；暂时减少寄宿标签可规避 |

## 发布前检查清单

- [ ] `package.json`、`package-lock.json`、`packages/server/src/index.ts` 版本号一致
- [ ] `CHANGELOG.md` 顶部已增加本版本章节
- [ ] `README.md` / `README.en.md` 中的版本号或「当前版本」描述无需改动（或已改）
- [ ] `npm run typecheck`、`npm run lint`、`npm run test` 全部通过
- [ ] `npm run dist:win` 产出安装包，并完成 `release:verify` 自检与真实启动冒烟
- [ ] Release 附件包含 `ttFolio-Setup-X.Y.Z.exe` 与校验信息
- [ ] 正文已按本模板撰写：有下载表、有更新说明、有 Full Changelog、无内部信息
- [ ] 正文第一行是仓库横幅，且旧版本 Release 正文里已不含横幅（只保留在最新版本上；`create-release.mjs` 会自动处理）
- [ ] `git tag -a vX.Y.Z -m "ttFolio vX.Y.Z"` 已推送，且 tag 签名/作者为仓库维护者本人
- [ ] 发布说明里的截图来自合成演示数据，不含真实路径与个人信息