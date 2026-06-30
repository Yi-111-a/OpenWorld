# ADR-0012 — 九宫格富集内容 + 切顶内饰 + 像素风 + FrameRonin 共享无缝

状态：Accepted（2026-06-30）
关联：spec/012-phase-grid-rich-pixel.md、GRID_WORLD.md、（前序）ADR-0011 / ADR-0006。

## 背景
spec/011 的九宫格「结构优先」已可玩、全连通，但成品空旷：建筑只是小方框、无内饰、缺摊位/地标/生活内容，密度远低于 WorldX 像素村庄示例。
同时 FrameRonin 式无缝在 2×2(`seam-conditioning.mjs`) 已有，但九宫格未复用；出皮为工笔风、非像素。

## 决策
1. **内容/位置/碰撞由代码确定性导出，图片只决定画风**（不让图像模型决定房屋数量/大小/位置/内饰/摊位/可走/碰撞/互动点）。新增 `grid-rich.mjs`：12-kind 预算 + `normalizeTileContent`/`completeMissingContentDeterministically` + 14 步 `buildTileContentLayout` + 12 套 `INTERIOR_PRESETS` 切顶家具 + `scoreTilePlayability` 硬门。建筑硬下限 12×10，built-up 保底大建筑+可见内饰。
2. **富集为 opt-in（`buildGridLayout(design,{rich:true})`）**，旧路逐字节不变 → 守既有 grid-world/grid-content/grid-world-bundle 测试；真实 bundle/skin 默认 rich。
3. **抽取共享无缝核**：`seam-core.mjs`（纯几何/掩码，进 CI）+ `overlap-template.mjs`（sharp DI）。九宫格用 `gridSeamGenerationOrder(n)` 中心向外 BFS + 透明重叠模板 + **代码层逐字节恢复受保护像素**（不依赖模型自觉）。2×2 旧 `seam-conditioning.mjs` 零改动。
4. **像素风默认**：`grid-style.mjs` Style Bible（`painterly` 可选）+ `prompts/grid-world-skin.md` 像素切顶提示词；`grid-world-seamless-skin.mjs` 无缝出皮（env 门控）。一体化 CLI `grid-world-pipeline.mjs`（`npm run map:grid-world`，离线产 design/layout/sketch/bundle，真实出图 `--real-image-gen`）。

## 备选方案
- **A：只靠加文生图提示词**。否决：图像模型仍随机决定房屋数量/大小→继续空旷、不可复现、违反权威真值原则。
- **B：把房屋继续做成小方块、靠出图放大**。否决：结构控制不住，建筑会消失/缩小。
- **C：再写一套九宫格专用无缝（与 2×2 重复）**。否决：重复逻辑、难维护。改为抽取共享核。
- **D（采纳）：内容预算 + 确定性富集布局 + 切顶内饰 + 共享无缝核 + 像素风**。最小破坏、可复现、可测、可玩。

## 后果
- 正面：地图不再空旷（建筑大、有内饰家具、摊位/地标、像素风、无缝硬保证），可玩 bundle 直接进 WorldX；全程确定性、离线可测、进 CI（+38 测试）。
- 代价：`grid-rich.mjs` 体量大；新增 10 个 tile 需同步草图/图例/出皮提示词；真实像素出图为 env 门控手动证据（不进 CI）。
- 约束保持：领域零依赖；LLM/图像只产皮、不写权威；旧路逐字节不变 + 原版 step1–6 不回归；真实出图 env 门控、可降级、不泄漏 key；NPC 运行时生成、不烘焙进背景。
