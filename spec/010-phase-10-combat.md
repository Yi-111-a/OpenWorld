# spec/010 — Phase 10：战斗（最后一个 Phase，收口）

- 状态：approved（规划）→ 实现中
- 关联：ADR-0010、`tasks/phase-10.yaml`、`harness/requirement-traceability.json`
- 前置：Phase 0–9 已 verified（移动 / 多图 / 经济 / 需求 / 地图 / 大世界 / 任务 / 声望 / 自主）
- 红线：`WX-SEC-REQ-001`——LLM **永不裁定胜负 / 永不直接改 hp**；战斗经**确定性纯规则 + 命令/动作 + 单事务 + 领域事件**。

## 0. 背景与目标

这是规划中的最后一个功能 Phase（收口）。前序已具备生命值（Phase 4 `hp`，落库、重启恢复、可用药恢复）。
Phase 10 加入**战斗机制**：被控/AI 角色可对在场目标发起**攻击**，由**确定性规则**结算伤害与生命值，
产生**战斗事件**，全程不经 LLM 裁定，落库、重启恢复。AI 可**自主反击**被攻击者（确定性、有界）。

**核心出口**：被控/AI 角色发起一次战斗 → 经规则结算生命值（复用 Phase 4 `hp`）→ 产生战斗事件 →
可重启恢复；非法/越界被拒、状态不变；满/无敌意世界零战斗（内置基线逐字节不变）；离线 `verify` 全绿。

**非目标（不在本期，明确划界、不静默丢弃）**：战斗类任务（讨伐/护送）作为后续增强（可在 Phase 7 任务体系上
扩 `defeat` 类型，本期不做）；技能/装备/暴击/命中概率（本期固定确定性伤害，无随机）；死亡惩罚/复活机制
（hp=0 记为"被击败"，可由 Phase 4 用药恢复；不引入永久死亡）。

## 1. 战斗结算（确定性纯规则）

纯模块 `server/src/core/combat.ts`，零 IO、零 LLM、无挂钟/随机：

- 常量：`DEFAULT_ATTACK_POWER = 20`、`MIN_DAMAGE = 1`、`HP_MAX = 100`、`HP_MIN = 0`。
- `resolveAttack(params) → AttackResult`，`params = { attacker: {id,mapId,location,pos?,hp,attackPower?}, target: {id,mapId,location,pos?,hp,defense?}, interactRadiusPx? }`：
  1. 校验顺序（任一失败 → `{ ok:false, code }`，**状态不变**）：
     - `self_target`：attacker.id === target.id。
     - `attacker_defeated`：attacker.hp ≤ 0（已倒下不能攻击）。
     - `target_defeated`：target.hp ≤ 0（目标已被击败）。
     - `cross_map`：不同图（`(a.mapId??null) !== (t.mapId??null)`）。
     - `out_of_range`：双方都有像素坐标且距离 > `interactRadiusPx`（缺坐标退化为"同图即可"，与经济近邻一致）。
  2. 伤害（确定性）：`damage = max(MIN_DAMAGE, (attacker.attackPower ?? 20) - (target.defense ?? 0))`。
  3. 结算：`targetHpAfter = clamp(target.hp - damage, 0, 100)`；`defeated = targetHpAfter === 0`。
  4. 返回 `{ ok:true, damage, targetHpBefore, targetHpAfter, defeated }`。
- 性质：纯函数、同输入逐字段一致；伤害有界（≥1）、hp 钳于 [0,100]。

## 2. 攻击命令（命令 + 单事务 + 事件 + 重启恢复）

- 服务 `server/src/services/combat-service.ts` `attack(attackerId, targetId)`（服务端可信，**不**查 `controlledBy`——
  那是端点职责；端点与 AI 模拟层共用此服务）：读双方 `hp`（`settleNeeds` 取当前值、保留体力）→ `resolveAttack` →
  **单事务**：`setNeeds(target)` 改 hp（保留体力）+ 追加 `combat_attack` 事件 → 返回结果。
- `combat_attack` 加入 `SimEventType`；事件 `data = { attackerId, targetId, damage, targetHpBefore, targetHpAfter, defeated }`，
  `tags` 含 `"combat"`。
- 端点 `POST /api/attack { attackerId, targetId }`：仅**被控**攻击者可发起（`getControlledBy`，守 `WX-SEC-REQ-001`）；
  双方须存在；规则失败 → 对应 4xx，状态不变。生命值复用 Phase 4 `character_needs` → **重启自动恢复**。

## 3. AI 自主战斗（确定性反击、有界、接入实时模拟）

- 服务 `server/src/services/combat-ai.ts` `stepAiCombat(aiIds, opts) → { attacks }`：对每个**非被控** AI（按 id 升序）：
  查最近 `windowTicks`（默认 2）内**以它为 target** 的 `combat_attack` 事件 → 取最近一次的攻击者 →
  若该攻击者**仍存活、同图、且本 AI 存活** → 经 `combat-service.attack` **反击一次**（确定性、每 AI 每 tick ≤1、
  全局 ≤ `maxAttacksPerTick`）。无近期来袭 → 不动作。
- 接入 `SimulationEngine.simulateTick`（被动结算与自主需求步之后），注入引擎自身 managers；**被控角色排除**。
- 因为基线世界**无任何 `combat_attack` 事件**，`stepAiCombat` 恒不动作 → 内置 N=5 tick 基线**逐字节不变**。

## 4. 可降级 / 安全

- 无目标 / 越界 / 已被击败 → 规则拒绝，状态不变、不抛。
- AI 反击仅在"近期被攻击且攻击者在场存活"时发生；一方被控时不会无限往返（被控方不自动反击）。
- LLM/视觉模型不参与战斗裁定（纯规则映射）；离线确定性进 CI。

---

## Requirements

### WX-COMBAT-REQ-001 战斗结算确定性纯规则
`core/combat.ts` 提供 `resolveAttack` 与常量（§1）。纯函数、确定性、零 IO、零 LLM。

**验收 WX-COMBAT-AC-001**：
- 合法攻击：`damage = max(1, attackPower-defense)`，`targetHpAfter = clamp(hp-damage,0,100)`，`defeated` 正确。
- 校验：`self_target` / `attacker_defeated`（攻击者 hp≤0）/ `target_defeated`（目标 hp≤0）/ `cross_map` / `out_of_range`
  （有坐标且超距）逐一被拒。
- 伤害 ≥1（高防御也至少掉 1）；hp 钳于 [0,100]；hp 恰好被打到 0 → `defeated=true`。
- 同输入逐字段一致（确定性）。
- 测试 `test/combat-rules.test.ts` 全过。

### WX-COMBAT-REQ-002 攻击命令（端点 + 单事务 + 事件 + 重启恢复 + 非法矩阵）
`services/combat-service.ts` `attack` + `POST /api/attack`（被控守门）。单事务改 hp（保留体力）+ `combat_attack` 事件。

**验收 WX-COMBAT-AC-002**：
- 被控攻击者对在场目标攻击 → 目标 hp 按伤害减少、`combat_attack` 事件落库（含 before/after/defeated）。
- 仅被控攻击者可发起：未被控 → 409 `not_controlled`，状态不变。
- 非法（自打 / 跨图 / 目标已被击败）→ 对应 4xx，hp 不变、无事件。
- 体力不受攻击影响（仅 hp 变）；**关库重开后 hp 与战斗结果保持**（复用 Phase 4 持久化）。
- 测试 `test/combat-flow.test.ts` 全过（真实世界 + supertest + 重启恢复）。

### WX-COMBAT-REQ-003 AI 自主战斗（反击 + 接入模拟 + 基线不破）
`services/combat-ai.ts` `stepAiCombat`（§3）+ 接入 `simulateTick`。非被控、确定性、有界；被控排除。

**验收 WX-COMBAT-AC-003**：
- 被攻击的非被控 AI（攻击者仍在场存活）→ 一次 `stepAiCombat` **反击**攻击者（攻击者 hp 减、`combat_attack` 事件
  以该 AI 为 actor）。
- 无近期来袭 / 攻击者已离场或被击败 → 不反击（状态不变）。
- **被控** AI 不被自主战斗驱动（`stepAiCombat` 跳过被控 actor）。
- 内置基线世界 N=5 tick（无任何攻击）→ `stepAiCombat` 零动作，事件序列/快照与 `baseline.json` **逐字段一致**。
- 全局动作 ≤ `maxAttacksPerTick`。
- 测试 `test/combat-ai.test.ts` 全过。

### WX-COMBAT-REQ-004 客户端战斗面板（可见、可发起）
客户端 `CombatPanel`：接管某角色后单击另一个角色 → 显示其生命值（`data-testid="combat-target-hp"`）+
「⚔️ 攻击」按钮（`data-testid="combat-attack"`）→ 经 `POST /api/attack` 发起攻击并显示伤害/击败结果。
仅"已接管 + 选中另一角色"时显示；权威 hp 变化全在服务端。

**验收 WX-COMBAT-AC-004**：
- 接管攻击者 → 单击另一角色 → `combat-panel` 出现，显示目标 hp 与攻击按钮。
- 点击攻击 → 目标 hp 条按伤害下降、状态区显示"造成 N 伤害"；hp=0 时按钮禁用（已被击败）。
- 未接管 / 选中自己 → 面板不显示。
- 客户端/服务端 typecheck 通过；离线 `verify` 全绿；Playwright 截图证据（env 门控、不进 CI）。

---

## 变更记录
- 2026-06-27：新建 spec（Phase 10 战斗，收口）。伤害/校验/反击量化定稿；复用 Phase 4 `hp` 持久化；
  战斗类任务/技能/随机命中明确划界为后续；守 `WX-SEC-REQ-001`（LLM 不裁定胜负）。详见 ADR-0010。
- 2026-06-27：补 WX-COMBAT-REQ-004（客户端战斗面板）——把已 verified 的 `/api/attack` 能力呈现为游戏内
  「⚔️ 攻击」按钮，使战斗可在浏览器内发起（镜像 ShopPanel/QuestPanel 的面板模式）。
