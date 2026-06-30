# ADR-0013 — 九宫格全局 Blueprint（去棋盘、连续世界坐标、道路穿越生 portal）

状态：Accepted（2026-06-30）
关联：spec/013-phase-global-blueprint.md、GRID_WORLD.md、（前序）ADR-0012 / ADR-0011。

## 背景
spec/011–012 的九宫格虽已富集、像素风、可玩，但结构仍是「逐 tile 各自为政」：每格独立排内容，道路/portal 在**每条 tile 边的中点**对齐，相邻关系是**全 8 邻死板互联**，地形是「每格一个居中色块」。
结果整张世界呈明显**棋盘格**观感 —— 道路沿 tile 边界走、河流被切片边界截断、传送口规则排列，缺少自然有机的大世界感。
问题根因是「先切片、后各自填」：tile 边界先于内容确定，结构无从跨界连续。

## 决策
1. **先全局、后切片（single global truth → slice）**：新增 `grid-global-blueprint.mjs` 的 `buildGlobalWorldBlueprint`，在一张**连续 `N*BLK × N*BLK` 世界坐标**上先画整张蓝图（POI 放置 → Prim MST + 回环道路 → Catmull-Rom 曲线分级 main/secondary/footpath → 偏心广场），再由 `grid-slice.mjs` 切成 N×N 可玩 tile。道路/地形/聚落天然跨越 tile 边界。
2. **portal 由「道路穿越边界」派生，不再对齐边中点**：`grid-slice.mjs` 的 `portalsFromRoadCrossings` 凡道路穿越 tile 边界处即生 portal；相邻关系**选择性**导出（仅有道路穿越才成边、同边可多门），由 `grid-world-bundle.mjs` 的 `buildGlobalMapDesign`/`writeGlobalWorld` 直接产显式 `fromPortal/toPortal` 的 `mapGraph`、落同形可玩 bundle。
3. **全局地形 mask（value-noise/fbm）**：`grid-terrain.mjs` 在世界坐标上用确定性噪声画 river/lake/forest/flower/farm，形状不规则、跨 tile 连续，`clearAroundRoads` 保道路不被淹。
4. **去棋盘量化门**：`grid-layout-review.mjs` 的 `reviewGlobalLayout` 给 `checkerboardScore`/`centeredPortalRatio`/`roadAxisDominance`/`tileBoundaryRoadRatio`/`enabledAdjacencyRatio`/`loopCount`，把「自然 vs 棋盘」变成可断言阈值。
5. **聚落沿 frontage 成簇**：`grid-clusters.mjs` 的 `layClusters` 沿道路/水岸成街区，复用 spec/012 `grid-rich` 建筑 scale bible + 内饰，单栋不跨 tile。
6. **叠加而非重写**：全局走 CLI `grid-world-pipeline.mjs --global-layout`，旧 `buildGridLayout`（legacy + rich）逐字节不变、原版 step1–6 与 quad 2×2 零改动；无缝上皮 `grid-global-seamless-skin.mjs` 复用 `seam-core`/`overlap-template`，env 门控、不进 CI。

## 备选方案
- **A：继续逐 tile 生成、靠出图掩盖棋盘**。否决：结构棋盘格仍在（道路/portal 对齐边中点、地形被截断），出图掩盖不了 gameplay 真值的规则感，且不可复现、违反权威真值原则。
- **B：放宽 portal 必须对齐边中点的约束、其余不动**。否决：portal 位置变了但道路/地形/邻接仍逐 tile 各自为政，河流仍被切断、邻接仍全 8 邻，治标不治本。
- **C：重写九宫格、删除逐 tile 路径**。否决：破坏 spec/011–012 既有测试/证据与逐字节基线，风险大、违反「不破坏既有」红线。
- **D（采纳）：先全局蓝图、后确定性切片 + 道路穿越生 portal + 全局地形/评分/聚落，作为叠加路径**。最小破坏、可复现、可量化去棋盘、可玩 bundle 同形。

## 后果
- 正面：整张世界去棋盘（弯路分级、portal 落在道路穿越处而非边中点、河流跨格连续、选择性邻接 + 回环、偏心广场），有自然大世界感；全程确定性、离线可测、进 CI（`grid-slice`/`grid-global-blueprint`/`grid-terrain` 共 31 测试通过）；可玩 bundle 与既有多图同形。
- 代价：新增 6 个模块（blueprint/slice/terrain/clusters/layout-review/seamless-skin），心智从「逐 tile」转为「全局再切」；`grid-clusters.mjs` 的 `layClusters` **当前无专属测试**（状态 `approved`，待补 `test/grid-clusters.test.ts`）；正式 `evidence/phase-13` manifest **尚未生成**（带测试通过项暂为 `implemented`，未达 `verified`）。
- 约束保持：领域零依赖；LLM/图像只产皮、不写权威（`WX-SEC-REQ-001`，全局结构全是确定性纯函数）；旧 `buildGridLayout`（legacy + rich）逐字节不变 + 原版 step1–6 + quad 2×2 不回归；单图世界仍正常加载；真实图像/无缝出皮 env 门控、可降级、不泄漏 key、不进 CI；NPC 运行时生成、不烘焙进背景。
