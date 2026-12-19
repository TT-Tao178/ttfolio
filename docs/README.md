# ttFolio 文档

这里收录 ttFolio 的对外文档。所有内容随仓库公开维护；内部开发台账、过程记录与决策草稿不在本目录发布。

## 入门

| 文档 | 适合谁 | 内容 |
| ---- | ------ | ---- |
| [README.md](../README.md) | 第一次听说 ttFolio 的人 | 项目简介、截图、快速下载、功能总览 |
| [常见问题 FAQ](faq.md) | 使用者 | 安装提示、数据目录、性能上限、报错排查 |
| [更新记录 CHANGELOG](../CHANGELOG.md) | 使用者 / 维护者 | 各版本变更 |

## 功能说明

| 文档 | 主题 |
| ---- | ---- |
| [Agent 动态页](features/agent-activity.md) | 每轮改动如何归组、来源如何识别、如何与基线对比 |
| [窗口寄宿](features/window-hosting.md) | 把 Cursor / VS Code / 浏览器嵌成标签页的原生子窗口 |
| [批量重命名](features/batch-rename.md) | 规则、九类冲突预检、分块执行与撤销语义 |
| [媒体库与找图](features/media-library.md) | 缩略图、主色筛选、感知哈希找相似与派生数据隔离 |
| [安全模型](features/security-model.md) | 本地监听、路径关口、只读内容端口、凭据与隐私边界 |

## 深入与二次开发

| 文档 | 内容 |
| ---- | ---- |
| [技术文档](technical.md) | 架构总览、运行形态与端口、路由域、核心模块、数据库迁移、前端结构、桌面外壳、测试与发布流程 |
| [代码地图 CODEMAP](CODEMAP.md) | 「改 X 去哪」：目录结构、常见改动入口、关键不变量、新增路由 / 功能的步骤 |
| [架构与功能逻辑图](architecture.html) | 可离线打开的单页静态图，双击即可在浏览器查看 |
| [贡献指南 CONTRIBUTING](../CONTRIBUTING.md) | 开发环境、目录命名、提交规范、本地门禁、AI 工具使用规则 |
| [发布说明模板](release-notes-template.md) | 维护者撰写 GitHub Release 正文的固定结构与检查清单 |

## 政策与协议

| 文档 | 内容 |
| ---- | ---- |
| [安全策略 SECURITY](../SECURITY.md) | 漏洞报告渠道与范围 |
| [行为准则 CODE_OF_CONDUCT](../CODE_OF_CONDUCT.md) | 社区参与约定 |
| [许可证 LICENSE](../LICENSE) | MIT |

## 文档约定

- 文档中的路径、项目名与截图均为合成演示数据，不包含任何真实用户目录。
- 相对链接一律指向仓库内文件；外链仅用于协议与致谢中的开源项目主页。
- 发现文档与实现不一致时，以代码为准，并欢迎提 Issue 指出。