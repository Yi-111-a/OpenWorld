# Phase 2 · 步骤 1+2 证据（数据模型 + 多图设计）

对应 TASK-P2-001（WX-MAP-REQ-003）+ TASK-P2-002（WX-MAP-REQ-001）。全部离线、确定性、无 API 调用。

## 产物
- `main-street-yamen.design.json` — 离线确定性产出的「主街 + 衙门」两张联通图设计（由 `orchestrator/src/multi-map-designer.mjs` 生成）。
- 数据模型：`server/src/types/map.ts`（`maps[]` + `mapGraph` 类型 + `normalizeWorldToMaps` 向后兼容规整 + `isMapGraphConnected` 连通性）。
- 设计层：`orchestrator/src/multi-map-designer.mjs` + 提示词 `orchestrator/prompts/design-world-multi.md`（不改原单图 `design-world.md`，新增并存）。

## 设计样例（main-street-yamen.design.json 摘要）
- maps: `main_street`(主街) + `yamen`(衙门)
- mapGraph: `main_street→yamen (north→south)`、`yamen→main_street (south→north)` — 成对双向，连通 ✓
- 角色按图归属（带 mapId）：主街 = 王掌柜/李半仙/陈阿狗；衙门 = 苏捕头/张三（全世界 5 人 ≤ 8）
- 红线：mapGraph 只含方向（north/south），**无门坐标**（坐标留待生成阶段确定性补）。

## 测试（offline，进 CI）
- `test/world-load-compat.test.ts`（WX-MAP-TEST-003）：旧单图 world.json → 规整为 maps:[一张]、内容不丢、恒连通；新版 2 图 → 暴露 2 个 map + 连通；过滤悬空/自环边；连通性负向（孤岛地图）。
- `test/multi-map-design.test.ts`（WX-MAP-TEST-001）：离线产 ≥2 图、连通、成对双向；每角色归属唯一 mapId 且合法；同输入两次逐字段一致（确定性）；anchor 指向本图内 region/element。

## 复现
```
WX_OFFLINE=1 npx vitest run test/world-load-compat.test.ts test/multi-map-design.test.ts
WX_OFFLINE=1 node -e "import('./orchestrator/src/multi-map-designer.mjs').then(m=>m.designMultiMapWorld('宋朝汴京：主街连衙门').then(d=>console.log(JSON.stringify(d,null,2))))"
```

## P2-003 生成（WX-MAP-REQ-002）
- `generators/map/src/multi-map-runner.mjs`：离线确定性合成每图 tmj+背景(内置 zlib PNG)+walkable+regions/elements；`solvePortals` 落门坐标；`writeMultiMapWorld` 写完整 bundle（config/world.json maps[]+mapGraph + scene + 角色带 map_id）。
- `test/multi-map-generate.test.ts`：四件套齐备、尺寸一致、regions 在界内、walkable 非空、portal 落对应边、两次生成逐字节一致。
- 离线 bundle 样例：`output/worlds/world-multimap-demo`（main_street 1600×1024 + yamen 1600×1024，门 north↔south）。

## P2-004 服务端（WX-MAP-REQ-004/006）
- `server/src/types/map.ts` 已含数据模型；`character_states.map_id` 迁移 + 存取；`WorldManager` 附加只读多图视图；`core/map-travel.ts` 纯解析（仅被控可跨图、须连通、落目标图 portal 内偏移）；`routes/travel.ts`（POST /api/travel、GET /api/map/:mapId、GET /api/maps）；perceiver 同图作用域过滤（单图 no-op）。
- `test/travel.test.ts`：被控角色 main_street→yamen，map_id 改变、落 portal、按图归属变化；非被控/未连通/未知角色被拒。
- `test/sim-map-scope.test.ts`：同 location 跨图角色互不感知；移到同图后可感知。

## P2-005 客户端穿行（WX-MAP-REQ-005）
- `client/src/systems/map-state.ts`（当前图/图列表/连接图 + 跨重载持久化）；`BootScene` 按 mapId 加载资产（main.tsx 在建 Phaser 前先拉取地图信息）；`WorldScene` 按图过滤角色 + 渲染边缘门 + 门近邻/世界地图穿行（整页重载重建场景，避免 EventBus 监听泄漏）；`ui/panels/WorldMap.tsx` 世界地图面板。
- e2e `e2e/multi-map-travel.spec.ts`：主街→衙门切图重建 + 新图自由移动仍有效（截图 `playwright/travel-yamen.png`、`travel-yamen-moved.png`）；连续 3/3 通过（新鲜服务端）。
- **回归**：Phase 1 e2e（移动/加速/对话）在单图世界 3/3 通过（multiMap=False，客户端走根路径，行为不变）。
- 红线：单图世界（/api/maps 返回 1 张图）一律走原根路径，BootScene/WorldScene 多图分支均 guard，Phase 0/1 基线不破。

## 仍属后续/未做
- 真实出图（每图 image+VLM）env 门控、不进 CI（离线用确定性合成占位）。
- AI 自主跨图（MVP 仅被控角色跨图）。
- 真实 LLM 多图设计路径（`ORCHESTRATOR_API_KEY`）已接好但 env 门控、不进 CI。
