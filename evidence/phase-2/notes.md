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

## 边界（本步骤未做，属后续 TASK-P2-003/004/005）
- 未按图出图（背景/TMJ/walkable）；未补 portal 坐标；未接服务端多图加载/travel；未接客户端切图。
- 真实 LLM 多图设计路径（`ORCHESTRATOR_API_KEY`）已接好但 env 门控、不进 CI。
