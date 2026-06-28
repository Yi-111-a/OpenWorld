# Phase 10 — 战斗（收口）证据

spec/010、ADR-0010、tasks/phase-10。离线 `npm run verify` 全绿（54 测试文件 / 339 测试，战斗新增 21 例）。
**至此 Phase 0–10 全部完成。**

## 运行环境
- 命令：`npx vitest run test/combat-*.test.ts`（战斗子集 21 例）、`npm run verify`（全门禁）
- 工作目录：仓库根（worktree `phase-10-combat` 分支）；node v24.14.1；退出码 0
- 详见 `combat-tests.txt` + `evidence/phase-0/<最新>/manifest.json`（verify 全门禁 manifest）。

## 进度（按 Requirement）
- **WX-COMBAT-REQ-001 战斗结算确定性纯规则** — verified。`server/src/core/combat.ts` `resolveAttack`：
  `damage = max(1, attackPower−defense)`、`targetHpAfter = clamp(hp−damage,0,100)`、`defeated`；校验
  `self_target`/`attacker_defeated`/`target_defeated`/`cross_map`/`out_of_range`（与经济近邻一致）。纯函数、零随机、零 LLM。
  测试 `test/combat-rules.test.ts`（伤害/防御下限/自定义攻击力/击败/五类校验/缺坐标退化/确定性，11 例）。
- **WX-COMBAT-REQ-002 攻击命令** — verified。`services/combat-service.ts` `attack`（单事务改目标 hp、**保留体力** +
  `combat_attack` 事件）；`POST /api/attack`（`getControlledBy` 守门，守 `WX-SEC-REQ-001`）；hp 复用 Phase 4
  `character_needs` → **重启自动恢复**（无新表）。`combat_attack` 加入 `SimEventType`。测试 `test/combat-flow.test.ts`
  （被控攻击→hp−20/体力不变/事件、连击至 0 defeated、未被控 409、自打 400/跨图 409/已击败 409、未知 404、重启恢复，6 例）。
- **WX-COMBAT-REQ-003 AI 自主战斗** — verified。`services/combat-ai.ts` `stepAiCombat`：非被控 AI 反击"近期
  （windowTicks=2 内）来袭且攻击者在场存活"者，经**同一** `combat-service.attack`，确定性、每 AI 每 tick ≤1、
  全局 ≤ `maxAttacksPerTick`、被控排除。接入 `SimulationEngine.simulateTick`（注入引擎自身 managers）。
  **无任何 `combat_attack` 事件（基线/和平世界）→ 恒不动作 → 内置 N=5 tick 基线逐字节不变**。测试
  `test/combat-ai.test.ts`（无来袭零动作 / 被攻击 AI 在 tick 内反击且攻击者 hp 减 / 被控受害者不反击 /
  攻击者已被击败则不反击，4 例）；既有 `baseline`·`offline-deterministic`·`sim-control-coexist` 全绿（基线未变）。

## 红线遵循
- **LLM 不裁定胜负 / 不直接改 hp**：伤害与胜负由纯规则得出；hp 经命令+规则+单事务+事件（`WX-SEC-REQ-001`）。
- **不破坏既有**：复用 Phase 4 hp（零新表）；`combat_attack` 为新增事件类型（附加）；无攻击→反击零动作→
  内置基线逐字节一致；被控角色 location/position 不被 tick 改动（战斗仅改 hp，且 AI 只反击、不主动开战）。
- **确定性、有界、可降级**：固定伤害无随机；每 AI 每 tick ≤1 反击、全局有界、窗口限制避免翻旧账；
  非法/越界/已击败→拒、状态不变、不抛；战斗由 hp 归零自然终止。
- 离线 `npm run verify` 无 key 无外网全绿（339 测试）。

## 明确划界（不静默丢弃）
战斗类任务（讨伐/护送）、技能/装备/暴击/命中概率、永久死亡——本期不做，作为 MVP 之后增强（见 ADR-0010）。
本期交付"攻击→确定性结算→事件→重启恢复→非法被拒→AI 反击"的核心机制。
