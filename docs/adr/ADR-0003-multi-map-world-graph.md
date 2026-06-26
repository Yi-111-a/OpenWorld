# ADR-0003 — 多地图：maps[] + mapGraph（边缘门 + 世界地图穿行）

- 状态：Accepted
- 相关：Phase 2；spec/003；ADR-0001/0002。
- 触发：用户要求"可以生成多地图"；并决策：连接方式 = 边缘门/传送点 + 世界地图，两者都要。

## 背景（WorldX 现状）
- 每个世界 = `config/world.json`（`locations[]` 是**单图内 region**，带 `adjacentLocations` 图）+ 单套 `map/`（`06-final.tmj` + `06-background.png` + `05-walkable-grid.json` + regions）。
- orchestrator 设计一张图；`generators/map` 多步 + VLM 审查产**一张**图。
- 服务端/客户端按单图假设：`WorldManager` 加载一个世界，`MapManager` 加载一张 tmj。

## 决策
**升级为"多地图世界图"，单图向后兼容**（思路借鉴 openworld 的世界图 + 每地点 bundle）：
1. **数据模型**：`world.json` 顶层加 `maps[]`（每图自带 `locations/mainAreaPoints/worldSize/资产路径`）+ `mapGraph`（边 `{fromMapId,toMapId,portal}`）。角色状态加 `map_id`。**兼容**：旧版无 `maps[]` 的 `world.json` 由加载器规整为 `maps:[一个]`（原 locations 即该图），旧世界文件零改动可跑。
2. **生成**：orchestrator 产多图设计 + `mapGraph`；`generators/map` **按图循环**，每图产独立 `map/<mapId>/`（tmj/背景/walkable/regions），每图过既有自洽校验。离线 mock 图像 → 确定性占位、可复现。
3. **服务端**：`WorldManager` 加载全部图；查询按 `mapId` 作用域；`GET /api/map/:mapId`；`POST /api/travel { characterId, toMapId, viaPortal? }` 校验后改 `map_id` + 落地坐标 + 落库。
4. **客户端穿行（两者都要）**：
   - **边缘门/传送点**：被控角色走到地图边缘 portal 格 → travel（门方式）→ 切相邻图入口；门精灵按 `mapGraph` 在边缘渲染（借鉴 openworld 门机制）。
   - **世界地图 UI**：图节点 + 连接边的总览 → 点目标图 → travel（世界地图方式）→ 快速切图。
5. **模拟作用域**：AI 角色按 `mapId` 在各自图内 tick；跨图移动 MVP 限被控角色 + 设计路线（AI 自主跨图留后续）。

## 备选（否决）
- **仍单图、用 region 假装多场景**：达不到"生成多地图"且空间/导航受限。否决。
- **只做世界地图传送、不做边缘门**（或反之）：用户要两者都要。否决单一方案。
- **AI 也自主跨图（MVP 即做）**：跨图感知/寻路/调度复杂度高，先限被控角色 + 设计路线，降风险。推迟。

## 红线
单图世界（含旧 `library/worlds`）仍正常加载运行；每张生成图过既有校验；不破坏 Phase 0/1（自由移动在每图内有效）；跨图为权威变化、经校验落库；离线 mock 图像下生成可复现；离线 verify 全绿。

## 后果
- 正面：真正的"多地图世界" + 两种穿行；向后兼容不破坏旧世界与基线。
- 代价：生成耗时随图数线性增长（真实出图更贵，故离线 mock 进 CI、真实路径门控）；数据模型/服务端/客户端多处改动需分 Task 推进。
- 后续：AI 自主跨图、跨图事件/经济联动、世界地图上的实时角色位置。
