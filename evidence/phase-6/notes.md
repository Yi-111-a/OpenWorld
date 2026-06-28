# Phase 6 证据 — 无缝 2×2 大世界（确定性拼装 + FrameRonin 式接缝条件生成 + 穿行复用 Phase 2）

- 分支：`phase-5-6-worldgen`（自 `phase-4-needs` @ 723f0e2 新建）
- Node：v24.14.1
- 生成 UTC：2026-06-27T03:22Z
- 离线门禁：`npm run verify` 全绿（结构 + 追踪链 + server/client typecheck + vitest 199 测试）。

## 需求与状态
- **WX-MAP-REQ-008 无缝 2×2 确定性拼装（进 CI 逐字节复现）** — verified
- **WX-MAP-REQ-009 无缝条件生成（FrameRonin 式邻块条件 + 接缝审查）** — implemented（编排全离线测；真实 `editImage` 接缝条件生成 env 门控、不进 CI）
- **WX-MAP-REQ-010 2×2 穿行复用 Phase 2（接缝主路连通 + 落点在路 + 单图兼容）** — verified

## 实现
- `generators/map/src/quad-world-runner.mjs`：`buildQuadMapDesign`（四块排 2×2 + east↔west/south↔north 双向 8 边 mapGraph）、`defaultQuadDesign`（确定性四方原野草/水/路）、`writeQuadWorld`（复用 `writeMultiMapWorld` 落完整 bundle + `vendors.json`）、`generateQuadAssets`。
- `generators/map/src/seam-conditioning.mjs`：`seamGenerationOrder`（(0,0)→(0,1)→(1,0)→(1,1)，每块取已生成邻块朝向本块那条边）、`extractEdgeStrip`（四向窄条）、`generateSeamlessQuad`（以邻块参考条条件生成 + 接缝审查重出≤3 + 降级，依赖注入）。
- CLI：`generators/map/src/build-seamless-quad.mjs`（先确定性拼可玩 2×2 世界、再 env 门控贴真实无缝皮肤）。

## 测试（见 `phase-6-tests.log`，全绿）
- `test/quad-world.test.ts`：4 图 + 8 有向边 + 邻接 east↔west/south↔north 对位 + 全连通；bundle 三件套；**每块全部 portal 落点格在同一最大连通可走块内**（接缝主路 BFS 连通、落点在路）；同设计两次生成 tmj/walkable/背景 **逐字节一致**。
- `test/seam-conditioning.test.ts`：生成顺序 + 非首块收到全部已生成邻块参考条（(1,1) 收左+上两条）；接缝审查前 N-1 不对齐→恰 N 次、采用第 N 版；恒不对齐→次数=max、降级、不抛；`extractEdgeStrip` 四向裁切区正确。
- `test/quad-world-load.test.ts`：`writeQuadWorld` 产物 `config/world.json` 含 `maps.length===4`/`mapGraph.length===8`/`metadata.multiMap`；每图 locations/mainAreaPoints/worldSize/资产路径齐且文件存在；每角色 `mapId ∈ 四块`、四块均有角色；附加 `config/vendors.json`。

## 穿行复用 Phase 2（WX-MAP-AC-010）
- `writeQuadWorld` 产物即合法多图世界，服务端既有加载器规整出 4 个 map、角色按 `mapId` 归属（`test/quad-world-load.test.ts` 离线验证）。
- 服务端 `/api/travel` + 作用域已由 Phase 2 `test/travel.test.ts`/`test/sim-map-scope.test.ts` 覆盖（零改动复用）。
- 浏览器穿行：`e2e/quad-world-travel.spec.ts`（env 门控 `WX_E2E=1`）经世界地图在 4 块间穿行 + 切图后右移；截图写 `evidence/phase-6/playwright/`。离线 CI 不运行（`test.skip`）。

## 红线遵守
- 确定性拼装/碰撞/路网/portal 纯函数、同输入逐字节复现，进 CI。
- 真实接缝条件生成 env 门控、可降级、不进 CI、不泄漏 key；无 key 时 `build-seamless-quad` 只做确定性拼装（程序化背景、仍可玩可穿行）。
- 单图世界与既有双图穿行行为不变（Phase 0–4 测试/证据未改）。

## v2（布局优先大地图 + 同源碰撞 + 协调提示词 + Ark 图生图）

实跑反馈：v1 每块仅 100×64（嫌小）、碰撞与画面无关（可穿河穿墙）、四块各画各的（画风/接缝乱）。v2 修复：

- **WX-MAP-REQ-011 布局优先大地图 + 同源碰撞** — verified。`quad-layout.mjs`：`solveBlockLayout`（**344×192@tile8 = 2752×1536**）→ typed 布局（哈希定位 hub + **仅向实际接缝边牵带拐弯的路、不再死板十字** + 河带只跨 ~62% 留缺口、过路架桥 + 森林 + 村落）；`deriveCollision` 同源导出碰撞（实测阻挡 ~15–19%、最大连通块覆盖可走区 ~97%）；`renderLayoutBackground` 同源程序化背景（**所见即所走**）。
- **WX-GEN-REQ-005 协调多块提示词** — verified。`coordinated-prompts.mjs`：一次 DeepSeek 产 N 块共享**画风圣经** + 各自**边缘契约**的指令；离线确定性回退。
- **WX-GEN-REQ-006 颜色启发式碰撞精修** — verified。`collision-refine.mjs`：按主色补判水/建筑为阻挡，只增不减 + 保护缝路/portal + 降级。
- **WX-MAP-REQ-012 Ark 图生图接通** — implemented。`gemini-flash-img.mjs` `editImage` 加 Ark 图生图分支（`buildArkEditBody`）；`seam-conditioning.buildConditioner` 图生图失败 → 降级 text-to-image。真实 Ark 图生图 env 门控、不进 CI。

测试（离线 verify 全绿，220 测试）：`test/quad-layout.test.ts`（尺寸/阻挡比/连通≥80%/背景同源/字节一致 + writeLayoutQuadWorld 大 bundle）、`test/coordinated-prompts.test.ts`、`test/collision-refine.test.ts`、`test/ark-edit-image.test.ts`。
程序化大地图样例：`output/worlds/world-quad-layout`（gitignored）；可玩起服 `WORLD_DIR=output/worlds/world-quad-layout npm run dev`。

## v2.1 — img2img-over-layout（画面跟随碰撞 + 接缝对齐，env 门控手动）

实跑确认**火山 Ark / Seedream 支持图生图**（`editImage` 真实调用返回有效图，~1MB）。据此把 `build-seamless-quad.mjs` 的出图改为
**img2img over 程序化布局背景**：每块以 `renderLayoutBackground(solveBlockLayout(...))`（道路/河/桥/建筑在精确碰撞位置的示意图）为参考图，
配 `STRUCTURE_PRESERVE` 指令让 Seedream **照此布局上色为水彩地图**；并把已生成邻块的真实边条贴到本块基底对应边界（FrameRonin 续接）。
效果：
- **画面跟随碰撞**：AI 重绘的道路/河/建筑落在布局位置 → 与 walkable grid 对齐（不再"贴了漂亮图却穿墙/错位"）；故 `collision-refine`（颜色精修）在此路径下已非必需。
- **接缝对齐**：缝路在固定边中点、两侧同源 + 邻块边条贴入 → 接缝处道路自然延续。
- **统一画风**：协调提示词 + img2img 风格一致。
证据图：`evidence/phase-6/quad-img2img-over-layout.png`（4 块拼图，可见路/河/桥/田与布局一一对应）。
碰撞仍只来自布局（覆盖背景不动 walkable grid）；真实出图 env 门控、不进 CI、可降级（无 key → 程序化背景）。

## v3 — 整图切块无缝 + 有机布局（WX-MAP-REQ-013，env 门控手动）

实跑可见两类"缝"→ 修复：
- **块内硬直边 → 有机形状**：`solveBlockLayout` 改弯曲河（wave 横向偏移）+ 不规则林斑（半径随角度起伏 blob）+ 散布村落（抖动位置/随机尺寸）+ 缓弯路（端点 16 格渐隐保接缝对齐）+ 共享调色板。阻挡比~17%、连通≥98%、确定性不变。
- **块间接缝 → 整图切块**：`renderCombinedLayoutBackground` 四块拼一整张（5504×3072）→ `build-seamless-quad` 降采样到 Seedream 4096×2288 → **一次 img2img** → 等分切回 4 块 → 贴皮。同图切片 → 相邻块边逐像素一致 → **零缝**；每块碰撞仍来自布局。

证据图：`evidence/phase-6/quad-seamless-sliced.png`（4 块拼回，路网/河/林跨块连续、无缝、有机）、`evidence/phase-6/game-organic.png`（游戏内：圆林/弯河/石桥/散村 + NPC）。
离线 verify 全绿（227 测试，新增 WX-MAP-AC-013：组合连续<20 / 切片往返字节一致 / 河林非几何填充率）。真实整图 img2img env 门控、不进 CI。

## 真实无缝世界（env 门控，手动）
配置 `.env` 后：`node generators/map/src/build-seamless-quad.mjs` → 先得确定性可玩 2×2 世界，再贴真实接缝皮肤；
`WORLD_DIR=output/worlds/world-seamless-quad npm run dev:server` 起服可玩。产物写 `output/`（gitignored）。
