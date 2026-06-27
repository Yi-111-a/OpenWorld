# Phase 9 — NPC 自主行为（需求驱动）证据

spec/009、ADR-0009、tasks/phase-9。离线 `npm run verify` 全绿（51 测试文件 / 318 测试，自主新增 18 例）。

## 运行环境
- 命令：`npx vitest run test/needs-ai-*.test.ts`（自主子集 18 例）、`npm run verify`（全门禁）
- 工作目录：仓库根（worktree `phase-9-autonomy` 分支）；node v24.14.1；退出码 0
- 详见 `needs-ai-tests.txt` + `evidence/phase-0/<最新>/manifest.json`（verify 全门禁 manifest，含各步骤退出码/commit/node）。

## 进度（按 Requirement）
- **WX-AUTO-REQ-001 需求感知确定性决策** — verified。`server/src/core/needs-ai.ts`：`decideNeedsAction`
  （体力<40 / 生命<50 → 用背包食物 / 买同图最便宜食物 / 不动作；体力优先；复用 `resolveItemEffect`
  判定"什么恢复什么 stat"）。纯函数、确定性、零 IO、零 LLM。测试 `test/needs-ai-rules.test.ts`
  （满值不动 / 用物优先 / 买物兜底最便宜 / 买不起·无货→none / hp 路径 / 体力优先 / 确定性，9 例）。
- **WX-AUTO-REQ-002 AI 自主满足需求** — verified。`server/src/services/needs-ai.ts` `stepAiNeeds`：
  非被控 AI 经**既有** `resolveBuy`（Phase 3 校验 + Phase 8 声望调价/累积）与 Phase 4 用物规则在**单事务**内
  自主"买食物 / 用食物→恢复"，追加带 `autonomy` 标签的既有事件（`npc_goods_sold`/`item_used`）；被控排除；
  每 AI 每 tick ≤1 动作、全局 ≤ `maxActionsPerTick`；确定性顺序与货物选取。测试 `test/needs-ai-flow.test.ts`
  （真实多图世界：买→用→体力回升过阈值、autonomy 事件、卖家声望 +3、被控排除、有界、重启恢复，6 例）。
- **WX-AUTO-REQ-003 接入实时模拟** — verified。`SimulationEngine.simulateTick` 在被动结算后调一次 `stepAiNeeds`
  （注入引擎自身 `characterManager`/`worldManager`，非被控、确定性、有界）。满值（stamina≥40 且 hp≥50）→
  `decideNeedsAction` 恒 `none` → **满值世界零动作**，内置 N=5 tick 基线与 `baseline.json` **逐字节一致**。
  测试 `test/needs-ai-sim.test.ts`（满值跑 tick 无 autonomy 事件 / 低体力 NPC 自主买+用+体力回升 / 被控排除，3 例）；
  既有 `baseline`·`offline-deterministic`·`sim-control-coexist` 全绿（基线未变）。

## 红线遵循
- **LLM 不改权威状态**：需求→动作为纯映射；买/用经既有命令+规则+单事务+事件（`WX-SEC-REQ-001`）。
- **不破坏既有**：满值零动作 → 内置基线逐字节一致；既有事件类型/表零改动（仅给事件加 `autonomy` 标签）；
  被控角色排除；自主变化落库、重启恢复；单图（mapId 皆 null 视为同图）/多图均适用。
- **确定性、有界、可降级**：AI 顺序与货物选取确定；每 AI 每 tick ≤1 动作、全局有界；无摊/买不起/无可用物→不动作不抛。
- 离线 `npm run verify` 无 key 无外网全绿（318 测试）。
