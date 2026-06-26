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
