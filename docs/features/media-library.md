# 媒体库与找图

媒体库把项目里的图片、音频与视频收拢成一面可以快速翻看的墙，并提供按主色与相似度找图的能力。所有派生数据（缩略图、主色、哈希）都只写入 ttFolio 的应用数据目录，**绝不写进你的项目目录**。

入口：项目页签中的「媒体」（`MediaTab`）。

## 能识别什么

- 媒体类型识别收敛在 `packages/shared/src/media.ts`（`mediaKindOf`），前后端同源：图片、音频、视频分别有扩展名白名单。
- 清单来自项目扫描的媒体索引表 `media_files`，随项目分析、文件监听与批量重命名联动更新。

## 缩略图：两级尺寸

| 级别 | 文件名 | 最长边 | 用途 |
| ---- | ------ | ------ | ---- |
| 网格 `g` | `<sha1(相对路径)>@g.webp` | 640px | 媒体库网格（兼顾 2x DPR） |
| 预览 `p` | `<sha1(相对路径)>@p.webp` | 1920px | 灯箱先出预览图 |

- 缩略图由渲染层用 canvas 解码缩放为 WebP 后上传，服务端是数据目录的唯一写者，落盘走临时文件 + rename 原子替换，避免读到半文件。
- 存放位置：`%APPDATA%\ttFolio\thumbs\<projectId>\`；全库配额 **2GB**，超出按 mtime LRU 淘汰；项目移除登记时级联清理。
- 读取端仍兼容旧版单级 `.png` 命名；缩略图是可重建的派生数据，删掉后会自动重新生成。
- 失败时诚实降级：索引读取失败按空处理，重新生成即可。

## 主色筛选

- 前端 `mediaDerivative.ts` 对图片计算 **12 色桶**（按色相 30° 分桶）的占比；低饱和（灰阶）像素不计入色桶，占比按有彩像素归一。
- 单一颜色占比 ≥ 4% 才记录；数值以千分比精度存入 `media_files` 派生列。
- 媒体库工具条提供 12 色主色筛选按钮，适合在大量截图、插画、封面里快速按色调收窄范围。

## 找相似（感知哈希）

- 对图片计算 **aHash**：缩到 8×8 灰度取均值二值化，得到 64bit（16 位十六进制）指纹。
- 在灯箱中点击「找相似」，按汉明距离筛选，距离 **≤ 10** 的图片视为相似。
- 这是轻量的感知哈希，适合找「近似重复 / 同系列 / 同一张图的不同裁切」，不做内容语义理解。

## 隐私与边界

- 媒体索引、缩略图、派生数据都只写 `%APPDATA%\ttFolio\`；项目目录保持只读。
- 缩略图通过只读内容端口的 `/thumbs` 提供，需要项目级能力票（`x-ttfolio-ctoken`）。
- 缩略图队列与回填在前端按需调度，不会一次性把整个项目所有大图全部解码。

## 常见问题

**为什么某张图没有缩略图？**
可能是不支持的格式，或正在生成队列中；稍等或重新进入媒体页即可。损坏的图片会失败并被跳过。

**删掉 `thumbs/` 会怎样？**
只是清掉缓存，不影响项目文件；再次浏览时会自动重新生成。

**找相似阈值能调吗？**
当前固定为汉明距离 ≤ 10，没有界面可调项。

## 相关源码

- 服务端：`packages/server/src/core/thumbs.ts`、`core/media.ts`、`routes/media.ts`、`static/userContent.ts`
- 共享：`packages/shared/src/media.ts`
- 前端：`packages/web/src/features/media/`（`MediaTab.tsx`、`Lightbox.tsx`、`thumbGen.ts`、`mediaDerivative.ts`、`useThumbQueue.ts`、`useThumbBackfill.ts`）
- 测试：`core/thumbs.test.ts`、`integration-media.test.ts`、`media.test.ts`、`features/media/mediaHelpers.test.ts`