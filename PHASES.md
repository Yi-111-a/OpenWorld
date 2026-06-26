# WorldX Fork — 路线图（Harness 工程）

目标：在 WorldX（一句话生成鲜活 AI 世界 + 精美出图）之上，用 Harness 工程加上
**自由移动任意角色** 与 **多地图生成/穿行**。每个 Phase 走 DoD：规格 → 任务 → 测试 → 证据 → 追踪 → `verify` 绿。

## 用户决策（已确认）
- **移动方式**：WASD 实时 **+** 点击寻路，二者都要。
- **模拟共存**：控制某角色时，其余 AI 角色 **照常活动**（边控边模拟，两套时钟共存）。
- **多图连接**：**边缘门/传送点 + 世界地图快速传送，都要**。
- **推进方式**：先写完整三阶段 spec/ADR（本批）评审通过后再实现。

## Phase 0 — Harness 引导（不改功能，锁基线）
装上工程纪律：`spec/`+`tasks/`+`harness/`(traceability+status)+`docs/adr/`+`evidence/` + **vitest 测试栈** +
`npm run verify` 离线门禁（typecheck + test + 追踪链校验 + 证据 manifest）+ **mock/deterministic provider 替身**（无 key 可跑）+
对现有"造世界→起服→跑 tick→回放"录基线证据。规格 `spec/001`，决策 ADR-0001。
**出口**：`npm run verify` 绿；现状被证据锁定；红线确立。

## Phase 1 — 自由移动（附身任意角色）
选中任意角色 → 接管 → **WASD + 点击寻路** 移动（碰撞/可走网格约束、地图边界内）；被控角色从 `buildTickIntents` 排除（AI 暂停），
其余角色 **照常 tick 模拟**；服务端权威位置同步 + `character_states` 扩 `x,y`(像素)+`controlledBy` 持久化、重启恢复；
松手 → 角色就地恢复 AI（不瞬移/不漂移）；玩家可主动发起对话/交互（走现有端点）。规格 `spec/002`，决策 ADR-0002。
**出口**：可选中任一角色用 WASD/点击移动并被墙阻挡；被控角色不在 tick 决策内、其余照常活动；位置重启一致；松手 AI 恢复。

## Phase 2 — 多地图生成 + 穿行
orchestrator 设计 **多张连通的图** + 图间连接图；generators 按图循环产 **N 张图**（tmj/背景/regions/walkable）；
数据模型 `world.json → maps[]`（每图独立 locations/资产）+ `mapGraph`（边：fromMap/toMap/portal）+ 角色带 `mapId`，**单图世界向后兼容**；
服务端多图加载/角色按图归属/切图端点；客户端 **边缘门/传送点 + 世界地图选图** 两种切图，被控角色穿行、场景重建。规格 `spec/003`，决策 ADR-0003。
**出口**：生成 2–3 图世界，每图通过既有地图校验；玩家经门 **和** 世界地图都能在图间穿行；角色按图归属；状态持久化；单图世界仍可用。

## 模块 / Requirement 前缀
`WX-HARNESS-*`（引导）、`WX-SEC-*`（安全红线）、`WX-MOVE-*`（移动）、`WX-MAP-*`（多地图）、
`WX-SIM-*`（模拟协调）、`WX-GEN-*`（生成）、`WX-UI-*`（前端）、`WX-PERSIST-*`（持久化）。
