# ADR-0010 — 战斗（最后一个 Phase，收口）

- 状态：Accepted
- 日期：2026-06-27
- 关联：spec/010、`tasks/phase-10.yaml`、ADR-0004（需求/hp）、ADR-0009（自主步接入 tick）、`WX-SEC-REQ-001`

## 背景

收口 Phase。已有 Phase 4 生命值（落库、重启恢复、可用药恢复）。战斗的关键风险：若让 LLM "裁定胜负"
或直接改 hp，则触红线且无法离线确定性验证。需要把战斗做成**确定性规则 + 命令 + 事件**，并且**不破坏**
前 9 个 Phase 的任何基线与行为。

## 决策

### D1：战斗 = 确定性纯规则 + 命令执行 + 复用 Phase 4 hp（LLM 不裁定）
- `core/combat.ts:resolveAttack` 纯函数：固定伤害 `max(1, attackPower-defense)`、hp 钳 [0,100]、校验在场/存活/同图/近邻。
  **无随机、无挂钟** → 同输入逐字段一致。
- `services/combat-service.ts:attack` 在**单事务**内改目标 hp（复用 Phase 4 `needs-store`，**保留体力**）+ 追加
  `combat_attack` 事件。hp 持久化沿用 Phase 4 → **重启自动恢复**，无需新表。
- 端点 `POST /api/attack` 用 `getControlledBy` 守门（仅被控发起外部命令）；AI 走模拟层调**同一** service（无需 controlledBy）。

### D2：AI 战斗 = 确定性反击，接入 tick 但"无来袭即零动作"
`stepAiCombat` 只在"近期被攻击且攻击者在场存活"时反击一次（读 `combat_attack` 事件、确定性、有界）。
接入 `simulateTick`（镜像 Phase 9 自主需求步）。因基线世界**无任何攻击事件**，反击恒不触发 → 内置基线
**逐字节不变**，不破坏 Phase 0 基线与既有模拟测试。

### D3：被控角色的处理
- 被控角色作为**攻击者**：只能经 `/api/attack`（玩家显式命令）发起，不被 `stepAiCombat` 自动驱动（被控 actor 排除）。
- 被控角色作为**反击目标**：玩家若主动攻击 AI，AI 可反击并减少**被控角色的 hp**（战斗由玩家发起，二者对等）。
  这只改 hp（权威 needs），**不**改被控角色的 location/position/控制权（仍守 WX-MOVE-REQ-003 的"位置不被 tick 改动"）。
- 一方被控时不会无限往返：被控方不自动反击 → 链路自然终止；双方皆 AI 时为一场有界对攻，由 hp 归零终止。

### D4：明确划界（不静默丢弃）
战斗类任务（讨伐/护送）、技能/装备/暴击/命中概率、永久死亡——**本期不做**，在 spec/ADR 显式记为后续增强，
避免"出口"之外的隐性范围蔓延。本期只交付"攻击→结算→事件→重启恢复→非法被拒→AI 反击"的确定性核心。

## 红线遵循

- **LLM 不裁定 / 不改 hp**：伤害与胜负由纯规则得出；hp 变化经命令+规则+单事务+事件（`WX-SEC-REQ-001`）。
- **不破坏既有**：复用 Phase 4 hp（零新表）；`combat_attack` 为新增事件类型（附加）；无攻击→ AI 反击零动作→
  基线逐字节不变；被控角色 location/position 不被 tick 改动。
- **确定性、有界、可降级**：固定伤害无随机；每 AI 每 tick ≤1 反击、全局有界；非法/越界/已击败→拒、状态不变、不抛。
- **离线可验证**：纯规则 + 真实世界流程 + 反击 + 基线回归全部离线，`npm run verify` 无 key 无外网全绿。

## 替代方案

1. **带命中率/暴击的随机战斗**：更"有趣"，但引入随机→离线不可逐字段复现、且需播种。→ 否决；固定确定性伤害。
2. **新增 `combatants`/`hp` 专用表**：与 Phase 4 `character_needs.hp` 重复，破坏单一真相。→ 复用 Phase 4 hp。
3. **AI 自主寻敌主动开战**：最"活"，但会破坏基线确定性、且无敌人数据来源（生成世界无 enemy 标注）。→ 取"反击"语义，
   仅在被攻击后触发，天然不破基线。
4. **战斗只在端点、不接 tick（纯命令）**：最稳，但"AI 发起战斗"不真实发生。→ 取折中：反击接入 tick，无来袭即零动作。

## 后果

- 新增 `core/combat.ts`、`services/combat-service.ts`、`services/combat-ai.ts`、`api/routes/combat.ts`、
  `combat_attack` 事件类型；`simulation-engine.ts` 增一处确定性反击步。
- 复用 Phase 4 hp 持久化（零新表）；基线不破。
- 至此 Phase 0–10 全部完成；战斗类任务/技能/装备等留作 MVP 之后的增强。
