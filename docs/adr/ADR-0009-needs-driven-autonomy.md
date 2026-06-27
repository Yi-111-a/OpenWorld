# ADR-0009 — NPC 自主行为（需求驱动）

- 状态：Accepted
- 日期：2026-06-27
- 关联：spec/009、`tasks/phase-9.yaml`、ADR-0004（需求）、ADR-0007（任务/AI 接任务）、`WX-SEC-REQ-001`

## 背景

Phase 4 的生命/体力数值至今"只衰减、不驱动行为"。Phase 9 要让需求**真正驱动 AI**：
饿/累的 NPC 自主买吃的并恢复。挑战：既有模拟引擎是 **LLM 驱动 + 含 `Math.random` 洗牌**，
若把"觅食"塞进 LLM 决策，无法离线确定性验证，也可能让 LLM 间接驱动权威状态（触红线）。

## 决策

### D1：自主 = 确定性纯规则决策 + 既有命令执行（镜像 Phase 7 quest-ai）
- 纯函数 `core/needs-ai.ts:decideNeedsAction(state) → {use|buy|none}`：把"体力<40 / 生命<50"映射为
  "用背包食物 / 向同图摊主买食物 / 不动作"，确定性、零 LLM、零随机。
- 服务 `services/needs-ai.ts:stepAiNeeds`：经**既有** `resolveBuy`（Phase 3 校验 + Phase 8 声望调价）与
  Phase 4 用物规则在**单事务**内执行，追加带 `autonomy` 标签的既有事件类型（`npc_goods_sold`/`item_used`）。
- 与 Phase 7 `quest-ai` 同构：服务层（服务端可信）无需 `controlledBy`，但**排除被控角色**，LLM 不裁定。

### D2：接入实时 tick，但满值零动作 → 基线逐字节不变
`simulateTick` 在被动结算后调一次 `stepAiNeeds`。因为 `decideNeedsAction` 在 `stamina≥40 且 hp≥50` 时恒
`none`，而内置基线世界与既有模拟测试**起始满值且只跑数 tick**，自主逻辑零动作 → 事件序列/快照与
既有 `baseline.json` 一致，不破坏 Phase 0 基线与任何既有模拟测试。

### D3：自主事件自持久化（与 quest-service 同例）
`stepAiNeeds` 在自己的 `db.transaction` 内完成"状态变化 + 事件落库"（原子），从 `simulateTick` 调用时
**不**把这些事件并入引擎的 `finalize` 批，避免二次 append——与 Phase 7 `quest-service`（命令路径自持久化）
一致。客户端经事件表 / 状态轮询观察到自主结果。

## 红线遵循

- **LLM 不改权威状态**：需求→动作是纯映射；买/用经既有命令+规则+单事务+事件（`WX-SEC-REQ-001`）。
- **不破坏既有**：满值零动作 → 基线/离线确定性/控制共存测试逐字段不变；既有表/事件类型零改动
  （仅给事件加 `autonomy` 标签）；被控角色排除；自主变化落库、重启恢复。
- **确定性、有界、可降级**：AI 顺序与货物选取确定；每 AI 每 tick ≤1 动作、全局有界；无摊/买不起/无可用物→不动作不抛。
- **离线可验证**：纯规则 + 真实世界流程 + 基线回归全部离线，`npm run verify` 无 key 无外网全绿。

## 替代方案

1. **把觅食并入 LLM 决策菜单（action-menu）**：最"自然"，但离线不可确定性验证、且让 LLM 间接驱动经济
   权威状态（触 `WX-SEC-REQ-001`）。→ 否决。
2. **每 tick 主动把体力写回 needs-store（替代惰性结算）**：能让"低体力"更易触发，但改既有 Phase 4 惰性
   衰减模型、风险大且无必要（`settleNeeds` 已能按 abs tick 结算当前体力）。→ 保持惰性结算。
3. **纯服务、不接实时 tick（完全照 quest-ai）**：最稳，但"跑若干 tick NPC 自主觅食"不在引擎内真实发生。
   → 取折中：接入 tick 但满值零动作，既真实又不破基线。
4. **新增 `need_satisfied` 事件类型**：更显式，但需扩 `SimEventType` 且与现有 `item_used`/`npc_goods_sold`
   语义重叠。→ 复用既有事件 + `autonomy` 标签，类型表零扩张。

## 后果

- 新增 `core/needs-ai.ts`、`services/needs-ai.ts`；`simulation-engine.ts` 增一处确定性自主步。
- 既有事件类型/表零改动；满值基线不破。
- 未来：自主跨图觅食、情绪/日程驱动、为完成任务主动寻路（Phase 7 `quest-ai` 已可接/完成，留作 live 扩展）、
  战斗自卫（Phase 10）。
