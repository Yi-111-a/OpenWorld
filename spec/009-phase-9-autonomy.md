# spec/009 — Phase 9：NPC 自主行为（需求驱动）

- 状态：approved（规划）→ 实现中
- 关联：ADR-0009、`tasks/phase-9.yaml`、`harness/requirement-traceability.json`
- 前置：Phase 0–8 已 verified（移动 / 多图 / 经济 / 需求 / 地图 / 大世界 / 任务 / 声望）
- 红线：`WX-SEC-REQ-001`——LLM 永不直接改权威状态；自主行为经**确定性纯规则 + 既有命令/规则 + 单事务 + 领域事件**。

## 0. 背景与目标

Phase 4 给了 NPC 生命/体力两条数值（体力按 game tick 衰减），Phase 3 给了商铺与买卖，
但**数值至今不驱动 AI**——NPC 不会因为"饿了/累了"自己去买吃的。Phase 9 让需求**真正驱动 AI**：
体力（或生命）跌破阈值的 NPC，自主地**用背包里的食物**恢复，没有则**向同图摊主购买食物**再恢复，
串起 经济 + 需求 + 决策。全程**确定性、有界、可降级**，不经 LLM 裁定。

**核心出口**：跑若干 tick，**低体力 NPC 自主觅食/购买并恢复**（体力回升过阈值）；满值 NPC 不动作
（满值基线逐字节不变）；被控角色不被自主逻辑干预；行为落库、重启恢复；非法不改；离线 `verify` 全绿。

**非目标（不在本期）**：像素级寻路动画（自主"走到摊前"以同图近邻退化表达，不引入新寻路）、
情绪/社交驱动的复杂日程、战斗（Phase 10）、AI 自主跨图旅行觅食。

## 1. 需求感知决策（确定性纯规则）

纯模块 `server/src/core/needs-ai.ts`，零 IO、零 LLM、无挂钟/随机：

- 阈值（固定、可量化）：`STAMINA_HUNGRY_AT = 40`（体力 `< 40` → 饿/累）、`HP_HURT_AT = 50`（生命 `< 50` → 伤）。
- `decideNeedsAction(input) → NeedsAction`，`input = { stamina, hp, inventory: {name,kind}[], vendorGoods: {npcId,goodId,name,kind,unitPrice,qty}[], gold }`：
  1. 确定**最紧迫的需求**：先看体力（自然衰减、最常触发）——`stamina < 40` → 目标 stat = `stamina`；
     否则 `hp < 50` → 目标 stat = `hp`；都不缺 → `{ type: "none" }`。
  2. 目标 stat 锁定后，找一件能恢复它的"可用物"（`resolveItemEffect(name,kind).stat === 目标`）：
     - 背包里有 → `{ type: "use", itemName, itemKind }`（多件时按 `name` 升序取第一）。
     - 否则在 `vendorGoods` 里找**买得起**（`unitPrice ≤ gold` 且 `qty ≥ 1`）且能恢复目标的货 →
       `{ type: "buy", npcId, goodId }`（多件时按 `unitPrice` 升序、并列按 `goodId` 升序，确定性）。
     - 都没有 → `{ type: "none" }`。
- 性质：纯函数、同输入逐字段一致；满值（`stamina ≥ 40 且 hp ≥ 50`）→ 恒 `{ type: "none" }`。

## 2. AI 自主满足需求（命令 + 规则 + 单事务 + 事件）

服务 `server/src/services/needs-ai.ts` `stepAiNeeds(aiIds, opts) → { used, bought, satisfied }`：

- 对每个**非被控** AI（按 id 升序、确定性）：结算其当前体力/生命（`settleNeeds` 到当前 abs tick）→
  收集**同图**摊主的可恢复货 → `decideNeedsAction` → 执行：
  - `use`：扣 1 件物品 + `applyEffect` 改数值 + `setNeeds` + `item_used` 事件（同 Phase 4 用物规则），
    事件 `tags` 含 `"autonomy"`。
  - `buy`：经 `resolveBuy`（含同图近邻/库存/金币校验、Phase 8 声望调价）→ 单事务扣买家金/加卖家金/减货存/
    加买家物品 + `npc_goods_sold` 事件（`tags` 含 `"autonomy"`）+ Phase 8 声望累积（卖家对买家 +3）。
  - `none`：跳过。
- **有界**：每个 AI 每 tick **至多一个动作**；全局 `≤ maxActionsPerTick`（默认 8）。
- **守门**：被控角色（`getControlledBy`/`listControlledCharacterIds`）一律排除，自主逻辑不替它决策。
- **确定性**：AI 顺序、货物选取均确定；不使用挂钟/随机。
- 一个 AI 第一 tick 通常**买**到食物、下一 tick **用**掉恢复（无库存→买→用的两拍自主闭环）。

## 3. 接入实时模拟（不破坏既有 + 重启恢复）

`SimulationEngine.simulateTick` 在被动结算后、决策波之前，对**非被控** AI 调一次 `stepAiNeeds`
（确定性、有界）。因 `decideNeedsAction` 在满值时恒 `none`，**满体力的世界基线逐字节不变**
（内置基线世界 N=5 tick 起始满值 → 自主逻辑零动作 → 事件序列/快照与既有 `baseline.json` 一致）。
自主产生的经济/需求变化经既有持久层落库 → **重启恢复**。

## 4. 可降级 / 安全

- 无商铺 / 买不起 / 无可用物 → `none`（不抛、不改状态）。
- 任何一步失败（如近邻不满足）→ 该 AI 本 tick 不动作，不影响其它 AI（隔离、有界）。
- LLM/视觉模型不参与（纯规则映射需求→动作）；离线确定性进 CI。

---

## Requirements

### WX-AUTO-REQ-001 需求感知确定性决策规则
`core/needs-ai.ts` 提供 `decideNeedsAction` 与阈值常量（§1）。纯函数、确定性、零 IO、零 LLM。

**验收 WX-AUTO-AC-001**：
- 满值（`stamina≥40 且 hp≥50`）→ `{type:"none"}`。
- `stamina<40` 且背包有食物 → `{type:"use", itemName, itemKind}`（食物，按 name 升序）。
- `stamina<40` 且无食物但同图摊主有买得起的食物 → `{type:"buy", npcId, goodId}`（按 unitPrice 升序、goodId 并列）。
- `stamina<40`、无食物、买不起/无摊 → `{type:"none"}`。
- `stamina≥40` 但 `hp<50` 且有药/可买药 → 目标 `hp` 的 use/buy；体力优先于生命（同时缺时先解体力）。
- 同输入逐字段一致（确定性）。
- 测试 `test/needs-ai-rules.test.ts` 全过。

### WX-AUTO-REQ-002 AI 自主满足需求（执行 + 落库 + 事件）
`services/needs-ai.ts` `stepAiNeeds`（§2）：经既有 `resolveBuy` + 用物规则在单事务内执行，
追加带 `"autonomy"` 标签的 `npc_goods_sold` / `item_used` 事件；被控排除；每 AI 每 tick 至多一动作、
全局有界；守 `WX-SEC-REQ-001`。

**验收 WX-AUTO-AC-002**：
- 低体力 AI（无食物、有金币、同图有食摊）→ 一次 `stepAiNeeds` **买**到食物（金币减、货存减一、背包多一、
  `npc_goods_sold` 事件含 `autonomy` 标签、卖家对其声望 +3）。
- 背包有食物的低体力 AI → 一次 `stepAiNeeds` **用**掉食物，体力按效果回升（`item_used` 事件含 `autonomy`）。
- 连跑两 tick（买→用）后该 AI 体力**回升过阈值**（≥40），第三 tick 起 `none`（不再动作）。
- **被控** AI 即使低体力也**不被自主处理**（`stepAiNeeds` 跳过被控）。
- 全局动作数 `≤ maxActionsPerTick`；非法（买不起/无摊）→ 状态不变。
- 测试 `test/needs-ai-flow.test.ts` 全过（真实世界 + 重启恢复对照）。

### WX-AUTO-REQ-003 接入实时模拟（满值基线不破 + 被控排除 + 重启恢复）
`SimulationEngine.simulateTick` 调 `stepAiNeeds`（非被控、确定性、有界）。满值世界零动作 →
内置基线逐字节不变；被控角色排除；自主变化落库、重启恢复。

**验收 WX-AUTO-AC-003**：
- 内置基线世界 N=5 tick（起始满值）→ 事件序列与角色快照与既有 `evidence/phase-0/baseline/baseline.json`
  **逐字段一致**（自主逻辑在满值下零动作，不污染基线）。
- 在一个低体力 NPC 的世界跑若干 tick → 该 NPC 自主买/用并恢复（`autonomy` 事件落库）。
- 被控角色不被自主逻辑改动（与 Phase 1 `sim-control-coexist` 行为一致）。
- 既有 `baseline` / `offline-deterministic` / `sim-control-coexist` 测试不变。
- 测试 `test/needs-ai-sim.test.ts` 全过。

---

## 变更记录
- 2026-06-27：新建 spec（Phase 9 需求驱动自主）。阈值/动作/有界量化定稿；采用"纯规则决策 + 既有命令执行"，
  镜像 Phase 7 `quest-ai`；自主行为接入实时 tick 但满值零动作→基线不破；守 `WX-SEC-REQ-001`。详见 ADR-0009。
