# Frame Map Demo · 无限扩图 Demo

一个独立、纯前端的「无限地图扩展 / 拼图」Demo。以一张中心源图为起点，向四周不断扩展出带**重叠区**的新 tile，用外部 AI 出图工具补齐每块内容，最终拼接成一张连续大图并可导出 / 复原。

代码位于 `tools/frame-map-demo/`（本文件路径均相对仓库根 `WorldX/`）。

---

## 1. 这是什么 + 与 FrameRonin 的关系（净室重写）

本 Demo 是对参考项目 **FrameRonin** 的「地图拼接（map-stitch）几何」的**净室重写（clean-room reimplementation）**，不是拷贝。

- 参考项目：FrameRonin — <https://github.com/systemchester/FrameRonin.git>
  - 默认分支：`main`
  - 研究时的 commit SHA：`4472253dbf848289a3631bef4bf4d101f2929490`
- **许可不明**：FrameRonin 仓库**没有 LICENSE 文件，`package.json` 里也没有 `license` 字段**，授权状态不明确。
- 因此我们**没有复制其任何源码**。我们仅在仓库之外做了一份 scratch 克隆用于学习其公开算法，随后**按观察到的算法自行重写**了等价几何（分段/重叠/向外扩展/模板偏移/导出边界），并在代码注释中记录了算法出处。**FrameRonin 的任何内容都没有被提交进本仓库。**

核心几何在 `src/core/geometry.ts` 顶部注释里写明了等价关系：

```
segmentSize = size / (count − (count−1)·r)
step        = segmentSize · (1 − r)      // 末段贴齐远边，消除浮点累积误差
```

### 与 WorldX 生产管线完全隔离

本 Demo 与 WorldX 生产客户端/服务端**互不依赖**：

- 自有 `package.json`、自有 Vite 应用、自有端口 **5310**（见 `vite.config.ts`）。
- **不 import** 生产 client/server 的任何模块。
- **不触碰** WorldX 的碰撞 / blueprint / NPC / mapGraph / TMJ / travel。

---

## 2. 安装与运行

所有 npm 命令在工具目录内执行；采样脚本需从仓库根执行。

```bash
# 安装依赖（在工具目录内）
cd tools/frame-map-demo
npm install
```

```bash
# 开发模式（Vite dev server，端口 5310）
npm run dev
```

```bash
# 构建 + 本地预览（生产构建后用 vite preview 起服，端口 5310）
npm run build
npm run preview
```

```bash
# 单元测试（纯几何，25 个测试，无需浏览器）
npm test
```

```bash
# 类型检查
npm run typecheck
```

```bash
# 采样 / 验收脚本（Playwright 无头驱动，需先 npm run build；从仓库根执行）
node tools/frame-map-demo/scripts/generate-sample.mjs
```

`generate-sample.mjs` 会自己 spawn `vite preview`（端口 5310）、用 Playwright 无头浏览器驱动 `window.__demo` 走完整验收流程，并把产物写入 `tools/frame-map-demo/demo-output/`：

- `demo-output/screenshots/` — `01-center.png`、`02-right-filled.png`、`03-expanded-grid.png`、`04-reimported.png`
- `demo-output/overlap-templates/` — 若干 overlap 模板 PNG
- `demo-output/stitched-map.png`、`map-stitch-project.json`、`map-stitch-project.zip`

> 该脚本依赖 `playwright`，并用 `makeTestTile` 生成的带标签测试图，**不调用任何外部 AI**。运行结束会自动杀掉预览服务。

`package.json` 的 scripts / 依赖（真实内容）：

```jsonc
"scripts": {
  "dev": "vite",
  "build": "tsc && vite build",
  "preview": "vite preview --port 5310",
  "test": "vitest run",
  "test:watch": "vitest",
  "typecheck": "tsc --noEmit"
}
// dependencies: jszip, react, react-dom
// devDependencies: @types/react(-dom), @vitejs/plugin-react, jsdom, typescript, vite, vitest
```

---

## 3. 如何使用（手动工作流 — v1 预期流程，无内置 AI API）

v1 是**手动出图闭环**：Demo 只负责几何、重叠模板、拼接、导入导出；实际「画内容」的一步交给外部 AI 工具。

1. **上传中心图**：点工具栏「上传中心图」。中心 tile = `{x:0,y:0,width:1,height:1}`（世界单位 1×1），像素尺寸取该图自然宽高（`unitW/unitH`），状态置为 `complete`。
2. **从已完成 tile 扩展**：在某个 `complete` tile 上点方向箭头 **↑ / ↓ / ← / →**（或右侧面板的方向按钮 / 「整圈」），在其外侧生成一块空（`empty`）邻居 tile。同一位置不会重复创建。
3. **下载模板**：在空 tile 上点「下载模板」（或面板里「下载 overlap 模板」），得到一张与目标 tile 等尺寸的**透明 PNG**，其中已画好相邻已完成 tile 的重叠像素（见 §4）。
4. **外部出图**：把模板拿到 Gemini / Seedream 等工具里，让它**沿用模板里已给出的重叠像素**、补全其余区域，生成一张同尺寸新图。
5. **上传新图**：回到该 tile 点「上传新图」，tile 变为 `complete`，重叠区自然对齐。
6. **继续扩展**：可以**从任意已完成 tile 继续向外扩展**——不是固定 3×3，而是可以一直向外生长，也可从任意方向继续。

### 视口操作

- **平移**：在空白处按住拖拽（点在 tile 的按钮上不触发拖拽）。
- **缩放**：滚轮（范围 0.05–8）。缩放 < 0.25 时会隐藏 tile 上的按钮以免糊成一团。
- **适应全部**：工具栏「适应全部」，自动缩放平移到包含所有 tile。
- **回到中心**：工具栏「回到中心」，把中心放回视口中央（zoom 0.5）。
- **显示/隐藏边框**：切换 tile 边框与 id 角标（complete=绿、empty=橙、选中=蓝）。

### 重叠率（overlap）

工具栏 overlap 滑块，UI 范围 **0–30%**，默认 **15%**（几何允许到 0.95，UI 收敛到 0–30）。重叠被**烘进 tile 坐标**：步进 `step = size·(1−overlap)`，向右每步位移即 `0.85`（overlap=15% 时）。overlap 越大，相邻 tile 叠得越深、模板给出的参考像素越多。

---

## 4. overlap 模板：如何下载 + 里面有什么

对一个空（目标）tile 下载的模板是一张**透明 PNG**：

- 尺寸 = 目标 tile 的像素尺寸（`tilePixelSize` = `width·unitW × height·unitH`，最小 1）。
- 底色透明（未被邻居覆盖处 alpha=0）。
- 所有与目标相交且**已完成、且有图**的邻居，把它们的像素画在**正确的偏移处**（`templateLayerOffset` = 相对世界坐标差 × unit，四舍五入到像素）；越界部分被裁掉，只保留落进目标框内的重叠像素。
- **角落 tile 可包含 2 个及以上邻居**（例如右下角 tile 同时与右、下两块相交，模板里会有两块重叠边）。
- 模板**不应用羽化**，是原始像素，便于 AI 精确对齐。

实现见 `src/render/canvas.ts` 的 `makeOverlapTemplateCanvas` / `templateForTile`；相交邻居筛选见 `src/core/geometry.ts` 的 `findTemplateNeighbors`（只取 `status==='complete' && imageUrl && 相交`）。下载文件名形如 `map_tile_<x>_<y>_overlap_template.png`。

---

## 5. 导出与复原

三种导出（工具栏）：

- **导出拼接 PNG**（`stitched-map.png`）：把所有已完成 tile 拼成一张大图。正确处理**负坐标**（以 min 归零重基），**关闭平滑插值**（`imageSmoothingEnabled=false`，保像素风），**导出时应用羽化**（中心 tile 不羽化）。见 `stitchCanvas`。
- **导出 JSON**（`map-stitch-project.json`）：只含几何 + 羽化 + 状态，**不含图像字节**。
- **导出 ZIP**（`map-stitch-project.zip`）：JSON + `images/` 图片字节。ZIP 内每 tile 图片存 `images/<safe-id>.png`（id 里的逗号/负号转安全字符），JSON 用 `imagePath` 引用。

JSON 结构（`SerializedProject`，见 `src/core/project.ts`）：

```jsonc
{
  "version": 1,
  "overlap": { "horizontal": 0.15, "vertical": 0.15 },
  "tiles": [
    {
      "id": "0,0",
      "x": 0, "y": 0, "width": 1, "height": 1,
      "status": "complete",
      "sourceTileId": "0,0",              // 可选：由哪个 tile 扩展而来
      "imagePath": "images/0_0.png",      // 仅 ZIP 导出时存在（JSON-only 导出为 undefined）
      "feather": { "top": 0, "right": 0, "bottom": 0, "left": 0 }
    }
  ]
}
```

**复原（导入）**：工具栏「导入」接受 `.json` 或 `.zip`。

- 导入 **ZIP**：解析 JSON + 把每 tile 的 `imagePath` 读成 object URL，`imageUrl` 已挂好、`complete` tile 恢复为完成态，并从中心图恢复 `unitW/unitH`。见 `projectFromZipBlob`。
- 导入 **JSON**（无图）：只恢复几何 + 羽化；因缺图，所有 tile 回落为 `empty`（`deserializeProject` 里「无图则回落 empty」的保护）。见 `projectFromJson`。

---

## 6. 羽化（Feather）

- 作用于**四条边**（top / right / bottom / left），每边百分比 **0–50**（UI 步进 5）。
- 算法为**简单线性 alpha 渐变**（`src/core/feather.ts`）：距该边 `distancePct` 未达羽化深度 `featherPct` 时 `alpha = distancePct/featherPct`，达到即 1；`featherPct=0` 表示该边不羽化。二维乘子 = 四边渐变之积，**角落双边相乘 → 淡出更快**。
- **非破坏性**：羽化不改源图，仅在导出（`stitchCanvas` → `featheredImageCanvas`）和预览时改写目标画布的 alpha 通道。
- **可预览**：工具栏「预览羽化」开关，对有羽化的完成 tile 生成 feathered 预览（中心 tile 不参与羽化）。
- 羽化**在导出时生效**，在 JSON/ZIP 中作为 `feather` 字段持久化。

---

## 7. 数据模型

来自 `src/core/types.ts`（世界坐标模型）：

```ts
// 坐标为「世界单位」= 中心源图尺寸的倍数；中心 tile = {x:0,y:0,width:1,height:1}。
// 像素尺寸由 unitW/unitH（中心源图自然像素宽高）单独承载 → 世界坐标与显示缩放解耦。

type Feather = { top: number; right: number; bottom: number; left: number }; // 每边 0..50 %

type MapTile = {
  id: string;                       // 规范化 tileKey "x,y"
  x: number; y: number;             // 世界单位，可为负
  width: number; height: number;    // 世界单位（中心图=1）
  status: "empty" | "complete";
  sourceTileId?: string;            // 由哪个已完成 tile 扩展而来（仅记录来源）
  imageUrl?: string;                // 运行时图像引用（object URL / data URL）；完成态才有
  feather: Feather;
};

type Overlap = { horizontal: number; vertical: number }; // 0..0.95，默认 0.15

type Project = {
  version: number;
  overlap: Overlap;
  tiles: MapTile[];
};
```

JSON 序列化形（`SerializedProject` / `SerializedTile`，见 `src/core/project.ts`）与 §5 一致：`imageUrl` 在磁盘上以 `imagePath`（ZIP 内相对路径）引用，图像字节存 ZIP。

关键坐标不变量（`src/core/geometry.ts`）：`tileKey` 用 `normalizeCoord`（`toFixed(4)` 去尾零、`-0→0`）量化坐标，保证同一位置只有一个 tile、连续同方向扩展坐标不漂移。

---

## 8. `window.__demo` 程序化 API

`src/ui/App.tsx` 在 `window.__demo` 上挂了一组方法，供无头验收脚本 / 脚本化调用（避免与浏览器下载对话框搏斗）。方法列表：

| 方法 | 说明 |
| --- | --- |
| `setCenterImage(dataUrl)` | 用 dataURL 设置中心图（等价「上传中心图」） |
| `expand(originId, dir)` | 从 `originId` 向 `dir`（`"up"\|"down"\|"left"\|"right"`）扩展；返回新 tile id 或 null |
| `expandRing(originId)` | 整圈扩展（split=4）；返回新增 tile id 数组 |
| `setTileImage(id, dataUrl)` | 给某 tile 挂图 → 置 complete |
| `setFeather(id, feather)` | 设某 tile 的四边羽化 |
| `setOverlap(v)` | 设 overlap（水平=垂直=v） |
| `templateDataUrl(id)` | 返回该 tile 的 overlap 模板 dataURL |
| `stitchDataUrl()` | 返回拼接大图 dataURL |
| `projectJson()` | 返回项目 JSON 字符串 |
| `state()` | 返回 `{ overlap, tiles:[{id,x,y,width,height,status}] }` 快照 |
| `neighborCount(id)` | 该 tile 的相交已完成邻居数（角落 ≥2） |
| `projectZipDataUrl()` | 返回项目 ZIP 的 dataURL |
| `importZipDataUrl(dataUrl)` | 从 ZIP dataURL 导入 |
| `importJson(text)` | 从 JSON 文本导入（无图） |
| `makeTestTile(label, hue)` | 生成一张 unit 尺寸带标签测试图 dataURL（验收用，无需外部 AI） |
| `fitAll()` | 适应全部 |

> 该 API 仅为验收 harness / 脚本化用途存在，不是给终端用户的正式接口。`scripts/generate-sample.mjs` 完整演示了它的用法（中心→右→右2→下→右下角断言邻居≥2→整圈填满>9块→再向外一圈→拼接/JSON/ZIP→重导入校验坐标一致）。

---

## 9. 许可与来源

- FrameRonin **无 LICENSE、无 `license` 字段 → 授权不明**。
- 本 Demo 为**净室重写**：未复制其任何源码；仅在仓库外做 scratch 克隆用于研究公开算法。
- 研究时的 scratch-clone commit SHA 已记录：`4472253dbf848289a3631bef4bf4d101f2929490`（分支 `main`）。
- 代码注释中标注了几何算法的等价出处（见 `src/core/geometry.ts` / `src/core/feather.ts` 头注）。

---

## 10. 当前限制

- **手动出图闭环**：v1 无内置 AI 调用，实际「画内容」一步靠外部工具（Gemini/Seedream）。
- **羽化为简单线性 ramp**：非高斯/非距离场，第一版够用但边缘过渡较硬。
- **未接入 WorldX**：碰撞 / TMJ / mapGraph / NPC / travel 本轮全部**不在范围内**，Demo 完全隔离。
- **截图 / 采样需要 Playwright**：`scripts/generate-sample.mjs` 依赖 `playwright`，且需先 `npm run build`。
- Canvas 渲染与 UI 仅浏览器可用；**纯几何**（`src/core/*`）无 DOM、可 node 直测（25 个单测）。

---

## 11. 将来接入 WorldX（本轮不实现）

`src/core/worldx-adapter.ts` 提供了一个最小接缝 `toFrameMapExport`，把 Demo 的世界单位 tile 布局导出为**像素坐标**的 tile 清单 + 总边界（纯函数、无 DOM，仅含已完成 tile）：

```ts
type FrameMapExport = {
  bounds: { x: number; y: number; width: number; height: number };  // 像素；x/y 恒 0
  tiles: Array<{ id: string; imagePath: string; x: number; y: number; width: number; height: number }>;
};

toFrameMapExport(project, unitW, unitH, imagePathFor): FrameMapExport
```

它把每 tile 用 `tileRect`（含负坐标重基）转成像素矩形，`bounds` 为拼接总尺寸。

**接入所需的最短额外适配层**（高层描述，本轮不做）：在 `FrameMapExport` 的像素 tile 布局之上，再写一层从「已导出的像素 tile 布局」派生 WorldX 所需资产的适配器——例如由拼接大图 + tile 网格派生 **碰撞层 / TMJ 图层 / mapGraph 节点与边**，把像素坐标映射到 WorldX 地图坐标系。`FrameMapExport` 是唯一需要跨过的稳定数据边界；WorldX 侧的碰撞/TMJ/mapGraph 推导应作为独立适配层实现，保持 Demo 本身零改动。
