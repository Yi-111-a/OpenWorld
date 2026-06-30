# 013 — 九宫格：全局 Blueprint（去棋盘、连续世界坐标、道路穿越生 portal）

把 spec/011–012 的「逐 tile 各自为政」九宫格升级为**先在一张连续世界坐标上画整张蓝图（道路网/地形/聚落/广场），再切片成 N×N 可玩 tile** 的全局管线。
道路自然跨越 tile 边界 → 在穿越处派生 portal（不再是「每边中点对齐」的棋盘格），相邻关系由蓝图选择性导出（不是全 8 邻死板互联）。
Blueprint 仍是唯一权威真值；图片只是皮。LLM/图像模型绝不直接改碰撞/区域/传送口/连接/地形（`WX-SEC-REQ-001`）。
决策见 ADR-0013。

**总红线：**
- **LLM/图像永不写权威状态**（`WX-SEC-REQ-001`）：全局结构（坐标/道路/地形 mask/聚落/portal/邻接/评分）全部是**确定性纯函数**输出（坐标种子伪随机，无 `Math.random` / 无挂钟）；真实图像仅在最后给整张世界缓冲上皮。
- **确定性逐字节复现**：同 seed → blueprint / slice / terrain 逐字节一致；真实出图 env 门控、不进 CI、可降级、不泄漏 key。
- **不破坏既有**：旧 `buildGridLayout`（legacy + rich 路）逐字节不变；原版单图 step1–6 与 quad 2×2 路径不回归；单图世界仍正常加载（`WX-MAP-REQ-003`）。全局管线为**叠加路径**（CLI `--global-layout`），默认 3×3 逐 tile 路径并存。

> **证据状态（诚实声明）：** 本 Phase 离线、确定性测试均已通过（见各 Requirement「测试映射」），但 **正式 `evidence/phase-13` manifest 证据目录尚未生成**（pending）。在生成并校验 `evidence/phase-13` 前，下列带通过测试的 Requirement 状态为 `implemented`（有测试且通过），**不得**标 `verified`。`WX-GEN-REQ-015`（聚落）当前**无专属测试**，状态为 `approved`（实现存在、测试待补）。

---

### WX-GEN-REQ-012 全局 Blueprint：连续世界坐标 + world↔tile + 确定性切片
**状态：** implemented
**描述：** `grid-global-blueprint.mjs` 提供纯函数 `buildGlobalWorldBlueprint(design)`：在一张连续 `N*BLK × N*BLK` 世界坐标上 ① 按功能确定性放置 POI（POI placement）；② Prim 最小生成树连通 POI + 追加少量回环（loop roads）；③ Catmull-Rom 曲线把折线道路平滑成弯路并分级 main/secondary/footpath（曲线道路分类）；④ 放一个**偏心**广场（off-center plaza，非死板居中）。`grid-slice.mjs` 提供 `worldToTile`/`tileToWorld`（世界↔tile 坐标互逆）、`sliceGridIntoTiles`（把整张世界缓冲切成 N×N 各自 `BLK×BLK` 的 typed tile）、`walkableComponents`（连通分量）。结构为纯几何/纯逻辑、无 sharp、进 CI。
**验收 WX-GEN-AC-012：**
①**坐标互逆**：对任意 tile/世界坐标，`tileToWorld(worldToTile(x,y))` 与 `worldToTile(tileToWorld(...))` 还原一致；`sliceGridIntoTiles` 产 N×N 张、每张 `BLK×BLK`、拼回与整张世界缓冲逐格相等；
②**确定性**：同一 `design`（同 seed）两次 `buildGlobalWorldBlueprint` 的世界 grid / POI / 道路 / portals **逐字节一致**；
③**道路分级**：道路被分类为 main/secondary/footpath 三级且 main 级存在（道路网非空、连通 POI）；
④**广场偏心**：广场中心**不**落在世界正中心格（off-center，偏移 > 0）。
**测试映射：** WX-GEN-TEST-012（`test/grid-global-blueprint.test.ts` + `test/grid-slice.test.ts`）

### WX-MAP-REQ-016 portal 由道路穿越边界派生 + 选择性邻接 + 显式多门可玩 bundle
**状态：** implemented
**描述：** `grid-slice.mjs` 的 `portalsFromRoadCrossings(worldGrid, n, blk)`：扫描每条 tile 边界，**凡道路（含桥）穿越处即生一对 portal**（落点为穿越处可走格，**不**强制对齐边中点）；`tileTravelConnectivity` 校验所有相邻 tile 经 portal 可互达。相邻关系**选择性**导出：仅当两 tile 间确有道路穿越才成边（不是全 8 邻死板互联），同一条边可有**多个** portal。`grid-world-bundle.mjs` 新增 `buildGlobalMapDesign(blueprint)`：由 `blueprint.portals` **直接**产 `mapGraph`（每对穿越 → 两条方向相反的有向边，显式 `fromSide/toSide` + `fromPortal/toPortal` 像素坐标）；`writeGlobalWorld(blueprint, outDir)` 与 `writeGridWorld` 同形落出可玩 bundle（`maps[]` + `mapGraph[]` + scene/world config）。
**验收 WX-MAP-AC-016：**
①**穿越生门、偏离中点**：在道路偏离边中点穿越的世界上，`portalsFromRoadCrossings` 在该穿越处生 portal，且其坐标**不等于**该边几何中点；无道路穿越的边**不**生 portal；
②**落点可走**：每个 portal 像素坐标对应 tile walkable grid 上为**可走**（值 0），且位于声明的那条边一侧；
③**全可达**：对标准全局设计，`tileTravelConnectivity(...).allReachable === true`（所有声明相邻的 tile 经 portal 互达）；
④**选择性邻接 + 多门**：相邻边数由实际道路穿越决定（非固定 8 邻全连），同一条边允许多个 portal；
⑤**同形可玩 bundle**：`buildGlobalMapDesign` 产出 `maps[]`（每项含 `id/name/locations/mainAreaPoints/worldSize/assets`）+ `mapGraph[]`，结构被既有多图加载校验接受；`writeGlobalWorld` 落出与 `writeGridWorld` 同形 bundle。
**测试映射：** WX-MAP-TEST-016（`test/grid-slice.test.ts` + `test/grid-global-blueprint.test.ts`）

### WX-GEN-REQ-013 全局地形 mask（河/湖/林/花田，跨 tile、不规则、value-noise）
**状态：** implemented
**描述：** `grid-terrain.mjs` 提供 `valueNoise`/`fbm`（确定性 value-noise + 分形布朗叠加，坐标种子伪随机）与 `paintTerrain(worldGrid, design)`：在**世界坐标**上用噪声阈值画 river/lake/forest/flower/farm 掩码 —— 形状**不规则**且**跨 tile 连续**（河流可贯穿多格、湖泊有机边界），不再是「每格一个居中色块」。`clearAroundRoads(worldGrid)` 保证地形不淹没已刻道路（道路带权威保留、可走不被堵）。纯函数、无 sharp、进 CI。
**验收 WX-GEN-AC-013：**
①**确定性**：同 seed 两次 `paintTerrain` 逐字节一致；`valueNoise`/`fbm` 同输入同输出、值域有界；
②**跨 tile 连续**：至少一种地形（如 river）的连通块**跨越** tile 边界（不被切片边界截断成独立色块）；
③**不规则**：地形掩码非矩形/非整格（边界格点既含地形又含非地形，形状粗糙度 > 阈值）；
④**不堵路**：`clearAroundRoads` 后，道路带上**无**地形阻挡格（河/湖不覆盖道路/桥，穿行不被堵）。
**测试映射：** WX-GEN-TEST-013（`test/grid-terrain.test.ts`）

### WX-GEN-REQ-014 全局布局评分（去棋盘 / 层级 / 可玩，量化阈值）
**状态：** implemented
**描述：** `grid-layout-review.mjs` 提供纯函数 `reviewGlobalLayout(blueprint)`：量化整张全局布局并给可读报告 —— `centeredPortalRatio`（portal 落在边中点附近的比例，越低越「非棋盘」）、`roadAxisDominance`（道路被水平/垂直主轴支配的程度，越低越自然）、`tileBoundaryRoadRatio`（恰沿 tile 边界走的道路占比，越低越自然）、`enabledAdjacencyRatio`（实际成边的相邻对 / 全 8 邻，反映选择性邻接）、`loopCount`（回环数）、`checkerboardScore`（综合去棋盘评分，越低越好）。
**验收 WX-GEN-AC-014：**
①**去棋盘量化**：对标准全局设计，`checkerboardScore < 0.5` 且 `centeredPortalRatio < 0.5`（portal 多数偏离边中点）；
②**自然道路**：`tileBoundaryRoadRatio < 0.5`（多数道路不沿 tile 边界走）；
③**选择性邻接**：`enabledAdjacencyRatio < 1`（非全 8 邻死板互联）且 `loopCount ≥ 1`（存在回环、非纯树）；
④**对照敏感**：构造一个「每边中点对齐 portal + 纯轴向道路」的退化布局 → `checkerboardScore` 明显升高（评分能区分棋盘 vs 非棋盘）。
**测试映射：** WX-GEN-TEST-014（`test/grid-global-blueprint.test.ts`）

### WX-GEN-REQ-015 建筑聚落 cluster（沿道路/水岸，复用 scale bible + 内饰，单栋不跨 tile）
**状态：** approved
**描述：** `grid-clusters.mjs` 提供 `layClusters(blueprint)`：沿**道路/水岸 frontage** 成簇布置建筑聚落（不再均匀撒点），复用 spec/012 `grid-rich` 的建筑 scale bible（硬下限 12×10）与切顶内饰 primitive。每**单栋**建筑 bbox 完整落在某一 tile 内（**不跨 tile 边界**），聚落整体可跨多 tile 形成连续街区。纯函数、坐标种子伪随机。
**验收 WX-GEN-AC-015：**
①**确定性**：同 seed 两次 `layClusters` 逐字节一致；
②**沿 frontage 成簇**：建筑沿道路/水岸排布（每栋到最近道路/水岸距离 ≤ 阈值），非均匀随机撒点；
③**单栋不跨 tile**：**每栋**建筑 bbox 完整落在单个 tile（`blk`）内，不跨 tile 边界；
④**尺寸/内饰复用**：每栋 ≥ 12×10、可见内饰建筑含 `grid-rich` preset 必备家具（复用 scale bible，不另立尺寸）。
**测试映射：** WX-GEN-TEST-015（**待补**：`grid-clusters.mjs` 当前无专属测试 → 状态 `approved`；补齐 `test/grid-clusters.test.ts` 覆盖上述 4 条后升 `implemented`/`verified`）

### WX-MAP-REQ-017 全局 blueprint 无缝上皮接线（复用 seam-core/overlap-template，env 门控、可降级、不进 CI）
**状态：** implemented
**描述：** `grid-global-seamless-skin.mjs`：在**整张世界缓冲**上做 FrameRonin 式无缝上皮 —— 复用 spec/012 的 `seam-core.mjs`（中心向外 BFS 顺序 + 重叠模板几何 + 受保护像素逐字节恢复）与 `overlap-template.mjs`，对整张世界（而非逐 tile）做接缝条件生成。真实出图 **env 门控 + 缺 key 跳过不抛 + 用确定性缓冲降级 + 不泄漏 key**，**不进 CI**；gameplay 仍以 blueprint 真值为准，图片只是皮。
**验收 WX-MAP-AC-017：**
①真实无缝出皮仅在 `IMAGE_GEN_*` env 齐备时触发，缺 key 跳过不抛、用确定性世界缓冲降级、日志/产物不泄漏 key；
②无缝核复用 `seam-core`/`overlap-template`（受保护像素恢复后整张世界缓冲尺寸不变、道路/portal 硬边不被羽化破坏）；
③上皮**不改**权威 blueprint（碰撞/portal/邻接/地形与上皮前逐字节一致）。
**（真实无缝出皮为 env 门控手动证据，不进 CI；CI 只覆盖纯几何/恢复逻辑。）**
**测试映射：** WX-MAP-TEST-017（无专属 CI 测试；复用 spec/012 `WX-MAP-TEST-015` 的 `seam-core`/`overlap-template` 覆盖；真实出图 env 门控不进 CI）

---

## 明确边界
- 全局管线为**叠加路径**（CLI `grid-world-pipeline.mjs --global-layout`），与默认逐 tile 3×3 路径并存；旧 `buildGridLayout`（legacy + rich）、原版单图 step1–6、quad 2×2 全部零改动、逐字节不变。
- 真实图像/无缝出皮 env 门控、不进 CI、可降级、不泄漏 key；纯坐标/切片/地形/评分/聚落几何全部确定性、进 CI（聚落测试待补）。
- 互动 anchor / NPC 语义不在本期裁定；NPC 由运行时生成，不烘焙进背景。
- 样例产物：`output/song-riverbank-global/`（确定性全局 bundle）。
