# Phase 12 证据 — 九宫格富集内容 + 切顶内饰 + 像素风 + FrameRonin 无缝 + 可玩 bundle

需求：WX-GEN-REQ-009/010/011、WX-MAP-REQ-015。规格 spec/012；决策 ADR-0012；设计 GRID_WORLD.md「富集像素管线」。

## 实现（新增/改）
- `generators/map/src/grid-rich.mjs`（新）：CONTENT_BUDGETS_V2(12 kind) + KIND_ALIAS + normalizeTileContent + validateContentBudget + completeMissingContentDeterministically + pickBuildingSize + INTERIOR_PRESETS×12 + placeInterior + buildTileContentLayout(14 步+有界回退) + scoreTilePlayability/scoreWorldPlayability。
- `generators/map/src/grid-content.mjs`（改）：tile 11–20（家具/地标/锚点）+ PALETTE/WALKABLE/SOLID_FURNITURE/CONTENT_TILES 扩展。
- `generators/map/src/grid-world.mjs`（改）：rich 路（按 family 铺底 + buildTileContentLayout + 切顶内饰渲染 + playability），旧路逐字节不变；connects 数组/对象归一。
- `generators/map/src/seam-core.mjs` + `overlap-template.mjs`（新）：gridSeamGenerationOrder/overlapBand/restoreProtectedRaw/featherBandMask + buildOverlapTemplate/restoreProtectedPixels。2×2 `seam-conditioning.mjs` 零改动。
- `generators/map/src/grid-style.mjs`（新）+ `prompts/grid-world-skin.md`（新）：像素 Style Bible + 出皮图例 + 像素切顶提示词。
- `generators/map/src/grid-world-skin.mjs`（改，富集+像素）+ `grid-world-seamless-skin.mjs`（新，FrameRonin 无缝出皮，env 门控）。
- `generators/map/src/grid-world-bundle.mjs`（改）：rich 默认 + landmark 元素 + interactionAnchors 进 bundle。
- `generators/map/src/grid-world-pipeline.mjs`（新）+ `package.json` `map:grid-world`：一体化 CLI（design→layout→sketch→bundle→可选 skin）。

## 测试（确定性、进 CI、无 sharp/无 API）
- `test/grid-world-content.test.ts`(6) · `test/grid-world-layout.test.ts`(9) · `test/grid-style.test.ts`(4) · `test/overlap-template.test.ts`(7) · `test/protected-pixels.test.ts`(9)。
- 既有 `test/grid-world.test.ts`/`grid-content`/`grid-world-bundle`/`seam-conditioning`/`quad-*` 零回归。

## 运行证据（北宋汴京 9 宫格 rich，artifacts/acceptance.mjs）
全部 ✓：商业格摊位 6（≥6）；9/9 格有建筑；9/9 格有可见内饰；铁匠铺含炉+砧；商店含柜台+货架；民居含床+桌；
无大面积空地（playability ok，min 80 / mean 96）；9 图 / 24 双向边可切换；所有 portal 可达；NPC 不在背景图（characters 由运行时生成）。
- `artifacts/rich-sketch.png`：富集结构草图（大建筑+切顶内饰+摊位+地标，不再空旷）。
- `output/grid-world/`、`output/bianjing-grid/`：`npm run map:grid-world` 离线产出的可玩 bundle + sketches(visual/semantic/layout.json)。

## 红线遵守
- LLM/图像只产皮、不写权威；内容/位置/碰撞/传送口/互动点确定性导出（无挂钟/无 Math.random）。
- 真实像素出图（含 FrameRonin 无缝 3×3）env 门控、不进 CI、可降级、不泄漏 key；本期未触发真实出图。
- 旧 `buildGridLayout` 不带 rich 逐字节不变；2×2 无缝与原版 step1–6 零回归。

## 追加：角色尺度升级（P0 修复，2026-06-30）
**根因**：角色绘制约 4×5 格，但家具是 1×1 点、建筑 20–26 格 → 室内 1% 家具 = 空旷巨盒、角色显小。
**修复（layout 主、image 次）**：
- `grid-rich.mjs` 新增 `SCALE`(角色基准) + `FURNITURE_FOOTPRINTS`(多格家具) + `buildingSizeForPreset`(尺寸由内容反推：墙+家具+活动区+通道) + 重写 `placeInterior`(多格家具贴墙、居中活动区、门→活动区走廊、每件必备家具有可走站位、活动区从门可达) + `validateEntrance`；`pickBuildingSize` 改为按 preset 内容定尺；放宽 BUILDING_TOO_SMALL 至 ≥8×7、EMPTY_GRASS 下限放宽(小建筑村落天然覆盖低)。built-up 铺装地 0.16→0.24。
- `grid-world.mjs` renderCellRich 多格家具渲染。
- 图像侧：`grid-style.pixelStylePhrase` + 两个 skin runner 的 STRUCT + 样板"角色:门:床"校准小样 强调角色为基准、家具够一人用不占满、房间紧凑可走非巨盒；`map-review.reviewGridTileScale`(VLM 软门，env 门控、降级通过)。
**结果**：建筑变为紧凑实用房屋(~9×8 满、客栈更大)、室内家具多格按人定尺、活动区可走、入口可达；旧路逐字节不变。
- 测试：`test/grid-world-layout.test.ts`(+4 尺度断言) + `test/grid-scale-review.test.ts`(5)；`npm run verify` 65 文件/420 测试全绿。
- 真实出图（非无缝像素 9/9，0 降级，自动烘焙进 bundle）：`output/bianjing-grid/images/skinned-stitched.png` —— 村落式紧凑民居/铺面，铁匠铺有大小合宜的炉+砧、卧房有床、铺面有货架，角色比例协调、非巨盒。
