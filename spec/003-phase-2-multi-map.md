# 003 — Phase 2：多地图生成 + 穿行（边缘门 + 世界地图）

把 WorldX 从"单图"升级为"**多张连通的地图**"：orchestrator 设计多图、generators 产多图、数据模型与服务端/客户端支持多图与穿行
（**边缘门/传送点 + 世界地图快速传送，两者都要**）。单图世界向后兼容。决策见 ADR-0003。

**红线：** 多地图为 `maps[]` 超集，**单图世界（`maps:[一个]`）仍正常加载与运行**（旧 `library/worlds` 不改即可跑）；
每张生成的地图通过既有地图校验（tmj/背景/walkable/regions 齐备且自洽）；不破坏 Phase 0/1（自由移动在每张图内仍有效）；
跨图为权威状态变化，经校验路径落库（守 `WX-SEC-REQ-001`）；生成的确定性部分在离线 mock 图像下可复现；离线 `verify` 全绿。

---

### WX-MAP-REQ-001 orchestrator 设计多图 + 图间连接
**状态：** approved
**描述：** 世界设计输出从单图扩展为 `maps[]`（每图：id/name/描述/buildingMode/regions/interactiveElements/characters 归属）+ `mapGraph`（边：`{ fromMapId, toMapId, portal }`，portal 描述在两图各自的位置/朝向）。离线替身产确定性多图设计。LLM 只产设计，不碰坐标真值。
**验收：**
- WX-MAP-AC-001：离线对一句话提示词产出 `maps.length≥2` 且 `mapGraph` 连通（每图从起始图可达）；每图的 characters 归属唯一 `mapId`；同输入两次设计逐字段一致。
**测试映射：** WX-MAP-TEST-001
**证据要求：** 多图设计 JSON + 连通性测试。

### WX-MAP-REQ-002 generators 按图循环产 N 张地图
**状态：** approved
**描述：** 地图生成管线（`generators/map`）按 `maps[]` **逐图执行**，每图产独立 `map/<mapId>/` 目录（`06-final.tmj`、`06-background.png`、`05-walkable-grid.json`、regions/elements）。离线用 mock 图像 provider 产确定性占位图，真实路径 env 门控、不进 CI。
**验收：**
- WX-MAP-AC-002：对 2 图设计离线生成 → 得 2 个 `map/<mapId>/` 目录，每个含 tmj+background+walkable-grid+regions，且每张图通过既有地图自洽校验（walkable 非空、regions 在图内、tmj 尺寸与 walkable 网格一致）；离线两次生成同一图字节一致。
**测试映射：** WX-MAP-TEST-002
**证据要求：** 多图产物清单 + 校验报告。

### WX-MAP-REQ-003 数据模型 maps[] + mapGraph + 角色 mapId（向后兼容）
**状态：** approved
**描述：** `config/world.json` 升级：顶层 `maps[]`（每图自带 locations/mainAreaPoints/worldSize/资产路径）+ `mapGraph`。角色状态加 `map_id`。**兼容**：旧单图 `world.json`（无 `maps[]`）由加载器规整为 `maps:[一个]`（其 locations 即原 locations），无需改旧世界文件。
**验收：**
- WX-MAP-AC-003：加载新版 2 图 `world.json` → WorldManager 暴露 2 个 map、各自 locations/walkable；加载**旧版单图** `library/worlds/*`（无 `maps[]`）→ 规整为 1 个 map 且现有行为不变（Phase 0 基线证据仍通过）。
**测试映射：** WX-MAP-TEST-003
**证据要求：** 新旧世界加载对照测试。

### WX-MAP-REQ-004 服务端多图加载 + 角色按图归属 + 切图端点
**状态：** approved
**描述：** `WorldManager` 加载全部图；`getCharactersByLocation`/对象查询按 `mapId` 作用域；`GET /api/map/:mapId`（该图的背景/walkable/regions/角色）。`POST /api/travel { characterId, toMapId, viaPortal? }`：校验该角色在某图的 portal 处（门方式）或允许（世界地图方式）→ 更新角色 `map_id`+落地坐标 → 落库。
**验收：**
- WX-MAP-AC-004：被控角色从图 A travel 到图 B → 其 `map_id=B`、落在 B 的 portal/入口可走格、A 的角色列表不再含它、B 含它；非法 travel（不在 portal 且非世界地图模式）被拒、状态不变。
**测试映射：** WX-MAP-TEST-004
**证据要求：** 跨图 travel 前后状态对照。

### WX-MAP-REQ-005 客户端穿行：边缘门 + 世界地图（两者都要）
**状态：** approved
**描述：** 客户端 `MapManager` 按当前 `mapId` 加载该图背景/walkable/regions，切图时重建场景（角色按该图归属重建）。两种穿行：
(a) **边缘门/传送点**——被控角色走到地图边缘 portal 格 → 触发 `POST /api/travel`（门方式）→ 切到相邻图入口；门精灵按 `mapGraph` 在边缘渲染。
(b) **世界地图 UI**——打开世界地图（图节点 + 连接边）→ 点目标图 → `POST /api/travel`（世界地图方式）→ 快速切图。
**验收：**
- WX-MAP-AC-005：Playwright 下，(a) 被控角色走到门 → 场景切到目标图、角色出现在入口；(b) 打开世界地图点另一图 → 切过去；切图后该图的 AI 角色照常活动、自由移动在新图仍有效。
**测试映射：** WX-MAP-TEST-005
**证据要求：** 两种穿行各一组 Playwright 截图（切图前后）。

### WX-MAP-REQ-006 跨图模拟作用域（角色在各自图内活动）
**状态：** approved
**描述：** 模拟以 `mapId` 为作用域：每个 AI 角色在其所属图内 tick 活动；感知/对话/寻路限于同图同位角色。跨图移动 MVP 限定于**被控角色**与**设计指定的路线**（AI 自主跨图留作后续）。被控角色切图后，原图与新图的 AI 各自继续。
**验收：**
- WX-MAP-AC-006：2 图世界跑若干 tick——图 A、图 B 的 AI 角色各自只与同图角色交互（无跨图寻路/对话）；被控角色切到 B 后，A 的 AI 继续活动、B 的 AI 把它视为在场。
**测试映射：** WX-MAP-TEST-006
**证据要求：** 双图 tick 作用域对照证据。

### WX-MAP-REQ-007 穿行落点：路网连通 + 角色位置稳定 + 到达不弹回
**状态：** approved
**描述：** 收口多图穿行的落点/位置稳定性三件事（均确定性、离线可验证）：
(a) **传送口在路网上、与路相连、贴近所选边**：边缘门 portal 不再"沿边扫描首个可走格"（可能落孤立可走块致角色凭空出现），改为优先取该图真实路网节点（`mainAreaPoints`，互相连通）里**离指定边最近**的点；无路网点时兜底取**最大连通可走块**中离该边最近的格。
(b) **角色位置稳定**：无服务端权威 `x,y` 的角色改为**按角色 id 播种的确定性取点**（同一角色每次重建落同一可走格），取代 `Math.random`；穿行只写**被控且穿行者**的权威 `x,y` → 一次穿行只移动被传送者，其余人保持各自位置（多次穿行不漂移、不集体跳、不挤到门口）。
(c) **到达不弹回**：服务端落点直接用目标图 `toPortal`（不再人工向内偏移）；客户端穿行重载后 ~1.5s 到达冷却内忽略"门近邻自动穿行"，避免落在返回门点立即反向穿行。
**验收：**
- WX-MAP-AC-007：①`portalOnSide` 对给定路网点集合，四个方向各返回离该边最近的**那个路网节点**（落点 ∈ 路网点集合）；无路网点时返回**最大连通块**内的格（绝不落孤立块）；同输入两次逐字段一致。②`MapManager` 同一角色 id 多次/跨场景重建取到**同一可走格**，且忽略 `Math.random`；一批角色重算与首次完全一致且非全部塌缩同格。③`resolveTravel` 的 `landing` **精确等于** `toPortal`（无 +64 偏移），缺 `toPortal` 时回退首个 `mainAreaPoint`。
**测试映射：** WX-MAP-TEST-007
**证据要求：** 单测报告（portal 连通/落点稳定/landing 无偏移）+ 离线 verify 全绿日志；多图穿行 Playwright（落点在门附近路点、其余角色不漂移）env 门控。

---

## 变更记录
- 2026-06-26：新增 **WX-MAP-REQ-007**（穿行落点收口：路网连通 + 位置稳定 + 到达不弹回），对应 TASK-P2-006。
  起因：手玩多图发现 (A) 传送口随机、落点与路网不连通（角色凭空出现），(B) 一次穿行所有角色被重新随机摆放（甚至挤到传送点）。
  方案见本节 (a)(b)(c)；实现于 `generators/map/src/compose-worlds.mjs`（portalOnSide 取最近路网点 + 最大连通块兜底）、
  `client/src/systems/MapManager.ts`（按 id 播种确定性取点）、`client/src/scenes/WorldScene.ts`（getCharacterPlacement 传 seedKey + 到达冷却）、
  `server/src/core/map-travel.ts`（落点直接用 toPortal，去人工偏移）。
