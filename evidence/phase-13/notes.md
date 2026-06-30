# Phase 13 证据 — 全局 Blueprint（连续坐标 → 切片）去棋盘 + 地形 + 聚落 + 无缝接线

需求：WX-GEN-REQ-012/013/014/015、WX-MAP-REQ-016/017。规格 spec/013；决策 ADR-0013；设计 GRID_WORLD.md。

## 根因（棋盘式宏观布局）
旧九宫格无世界坐标层：每格 = `col*blk,row*blk` 独立 64×64 图章；路 = 每格「边中点→格心」十字（`edgeMid`→`corridor`）；
portal 钉死边中点 0.5；每格强制满 + 全邻接连通；预算按格；地形每格椭圆/散点；建筑每格散点。→ 宏观呈井字棋。

## 实现（新增/改；纯确定性，无 sharp/IO/随机/挂钟）
- `generators/map/src/grid-global-blueprint.mjs`（新）：`buildGlobalWorldBlueprint` —— 连续世界坐标(n*blk=192) → POI 偏心布点(每 tile≥1) → Prim MST + 回环 → Catmull-Rom 弯路分级(main/secondary/footpath) → 偏心 FLOOR 广场 → `layClusters` 聚落 → roads-last → `clearAroundRoads` → 封纯自然孤兜 + 碰穿结构孤兜 → 切片产 portal + 评分。
- `generators/map/src/grid-slice.mjs`（新）：`worldToTile/tileToWorld/sliceGridIntoTiles`；`portalsFromRoadCrossings`（扫边界两侧皆道路的连续段 → 段中点 portal，两侧同世界坐标对齐，非边中点；无路穿越则无门）；`tileTravelConnectivity`；`walkableComponents`；`sealIsolatedNaturalPockets`（封纯草地孤兜）；`connectStrandedComponents`（碰穿含建筑孤兜接回主网）。
- `generators/map/src/grid-terrain.mjs`（新）：`valueNoise/fbm`；`paintTerrain`（河 Catmull-Rom / 湖 metaball 偏心 / 林·花田·石 fBm 阈值，跨 tile、不规则、保 POI 邻域；只覆盖草地）；`clearAroundRoads`（去贴路林石窄缝，不动水→留桥）。
- `generators/map/src/grid-clusters.mjs`（新）：`layClusters` —— 沿道路/水岸 frontage 成簇（商/居/坊/港/园），**复用** `buildingSizeForPreset`/`placeInterior`/`INTERIOR_PRESETS`/`buildCompound`/Scale Bible；单栋不跨 tile；门朝最近道路 + 引路；有界回退。
- `generators/map/src/grid-layout-review.mjs`（新）：`reviewGlobalLayout` —— centeredPortalRatio/roadAxisDominance/tileBoundaryRoadRatio/enabledAdjacencyRatio/loopCount/checkerboardScore + 硬门。
- `generators/map/src/grid-world-bundle.mjs`（改，追加）：`buildGlobalMapDesign` + `writeGlobalWorld`（显式 fromPortal/toPortal → 选择性邻接 + 同边多门，绕 multi-map「每边单槽」；落点优先连通网络格）。`emitWorldBundle` 共享，`writeGridWorld` 输出不变。
- `generators/map/src/grid-global-seamless-skin.mjs`（新）：全局整图 buffer 喂 `seam-core`/`overlap-template`（**原样复用**），FrameRonin BFS→overlap→generate→restore→stitch；env 门控、不进 CI、可降级（每块 catch→确定性草图皮）、不泄漏 key。
- `generators/map/src/grid-world-pipeline.mjs`（改）：`--global-layout`（design→全局草图(visual/semantic/debug)+9 分块草图+report→可玩 bundle）+ `--seamless --real-image-gen` 接全局无缝皮+烘焙。
- 旧路：`buildGridLayout`（legacy + rich）逐字节不变；原版 step1–6、quad 2×2、`writeGridWorld` 零回归。

## 测试（确定性、进 CI、无 sharp/无 API）
- `test/grid-slice.test.ts`、`test/grid-global-blueprint.test.ts`、`test/grid-terrain.test.ts`、`test/grid-clusters.test.ts` —— 见 `tests-phase13.txt`：**4 文件 / 43 测试全绿**。
- 覆盖：同 seed 逐字节一致；整图**单一可走连通块**；内容 tile 旅行全可达；非全邻接(<1)；portal 非全中点；portal=道路真实交点 + 两侧对齐 + 落可走格；路不沿 tile 边界；道路三级层级；≥1 地形跨 tile + mask 非矩形 + 湖偏心；建筑成簇 + 复用内饰 + 单栋不跨 tile + 门宽=DOOR_WIDTH；封自然孤兜/碰穿结构孤兜后单连通；bundle 9 图双向成对 + 显式 portal 落可走格。
- 全量 `npm run verify` 离线全绿（structure + trace-links + server/client typecheck + 460 测试），零回归。

## 运行证据（宋代河岸城镇 seed 271828，artifacts/）
`node generators/map/src/grid-world-pipeline.mjs --prompt "宋代风格的河岸城镇…" --seed 271828 --global-layout --output output/song-riverbank-global`
- `global-report.json`：checkerboard **0.117** / centeredPortalRatio 0.2 / roadAxisDominance 0.154 / tileBoundaryRoadRatio 0.035 / enabledAdjacencyRatio 0.667(非全邻接) / loopCount 2 / 可走块 **1** / pass ✓。
- `global-visual.png`：不显 tile 边界 —— 连续自然世界（弯路环线 + 河口枢纽 + 偏心湖 + 跨 tile 河林 + 聚落）。
- `global-debug.png`：叠 tile 边界(红)+portal(青) —— 道路偏心穿界、河上桥接产门、无路河边界不产门。
- `global-semantic.png`：语义图。`bundle-world.json`：9 图 / 24 边可玩 bundle（24/24 toPortal 落可走格、全双向成对）。

## 红线遵守
- LLM/图像只产创意/皮，永不写权威态（结构/碰撞/道路/portal/互动点全确定性纯函数导出，无挂钟/无 Math.random）—— OWX/WX-SEC-REQ-001。
- 真实无缝出图 env 门控、不进 CI、可降级、不泄漏 key；本期未触发真实出图（WX-MAP-REQ-017 维持 implemented：实拍 AC 不在离线 CI 内）。
- 旧 `buildGridLayout`/原版/quad 零回归；`writeGridWorld` 输出不变；新路全为附加 opt-in（`--global-layout`）。

## 工作树状态
本 phase 与 Phase 11/12 同处未提交工作树（manifest `gitDirty: true` 如实记录）。证据对应当前 commit + 工作树；如后续改字节须重生成。
