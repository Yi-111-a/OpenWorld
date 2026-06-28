# Phase 8 — 声望 / 后果（Reputation & Consequences）证据

spec/008、ADR-0008、tasks/phase-8。离线 `npm run verify` 全绿（48 测试文件 / 300 测试，其中声望新增 40 例）。

## 运行环境
- 命令：`npx vitest run test/reputation-*.test.ts`（声望子集）、`npm run verify`（全门禁）
- 工作目录：仓库根（worktree `phase-8-reputation` 分支）
- node：v24.14.1；退出码：0；UTC：2026-06-27T09:07:35Z
- 详见 `reputation-tests.log`（声望 5 文件 40 例全过）+ `evidence/phase-0/<最新>/manifest.json`（verify 全门禁 manifest，含各步骤退出码/commit/node）。

## 进度（按 Requirement）
- **WX-REP-REQ-001 声望模型纯规则** — verified。`server/src/core/reputation.ts`：`resolveReputationDelta`
  （`quest_completed +15` / `npc_goods_sold +3` / `npc_goods_bought +1` / 其它 `0`，确定性、不经 LLM）、
  `clampReputation`（[-100,100] 取整）、`reputationTier`（阈值 ±25）、`reputationLabel`、
  `adjustUnitPrice`（factor=clamp(1−score·0.004,0.6,1.4)，score=0→base，单调不增、有界整数≥1）。
  测试 `test/reputation-rules.test.ts`（delta 映射/钳制/层级/调价边界/单调性，13 例）。
- **WX-REP-REQ-002 声望持久化** — verified。`db.ts` 附加 `reputation(holder_id,toward_id,score,…)` 表
  （CHECK 钳于 [-100,100]，既有表零改动）；`store/reputation-store.ts`：`getReputation`（缺省 0）、
  `bumpReputation`（读-加-钳-写）、`set/列举`。测试 `test/reputation-store.test.ts`（缺省 0/累加/钳制/有向/
  列举/**关库重开恢复**/既有表仍在，7 例）。
- **WX-REP-REQ-003 事件驱动累积** — verified。`services/reputation-service.ts` `applyReputationForEvent`
  在 buy/sell/completeQuest 的**既有单事务内**按纯规则更新声望 + 追加 `reputation_changed` 事件
  （`SimEventType` 新增）；delta=0 / holder===toward / 已达边界 → 不写不发噪声。测试
  `test/reputation-accumulate.test.ts`（买入 +3 / 再买累加 +6 / 完成委托 +15 / 主变化失败零变化 /
  未被控零变化 / 既有 `npc_goods_sold`·`quest_completed` 事件与记忆不变 / 映射边界，7 例）。
- **WX-REP-REQ-004 价格后果** — verified。`core/economy.ts` `resolveBuy` 增可选 `reputationScore`
  （默认 0→基准价，Phase 3 逐字不变）→ `adjustUnitPrice` 实收价 + 返回 `basePrice`/`effectiveUnitPrice`；
  `routes/economy.ts` `/api/buy` 按当前声望结算、`/api/vendor` 回 `reputation` 与每货 `effectiveUnitPrice`。
  测试 `test/reputation-buy.test.ts`（score=0 基准价 / friendly 折扣 / wary 加价 / vendor 端点实收价+声望 /
  未被控 friendly 仍被拒，8 例）。既有 `economy-buy`·`economy-rules` 回归全绿。
- **WX-REP-REQ-005 态度暴露 + 委托门控** — verified。`GET /api/reputation`（`routes/reputation.ts`，挂载 index.ts）；
  `core/quests.ts` `resolveAcceptQuest` 增可选 `giverReputationTowardActor`（默认 0 放行→Phase 7 不变），
  `wary(≤-25)` → `low_reputation`；`quest-service` 读当前声望传入；`/api/quest/accept` 映射 409。测试
  `test/reputation-gate.test.ts`（GET 缺省 0/中立、wary/戒备、缺参 400、列举；戒备拒接且进度不变、
  陌生照常接、-24 边界仍可接，8 例）。既有 `quest-flow` 回归全绿。
- **WX-REP-REQ-006 客户端可见** — implemented。`client/.../ShopPanel.tsx` 显示「对你的态度」层级+分值
  （`data-testid="shop-reputation"/-tier/-score`）+ 货架实收价（折扣标原价/加价红字）；
  `types/api.ts` 增 `ReputationInfo` + 货物 `basePrice`/`effectiveUnitPrice`；`api-client.ts` 增 `getReputation`。
  Playwright `e2e/reputation.spec.ts`（env 门控 `WX_E2E=1`，接管买家→开商铺→声望条可见→买入后分值上升+截图）。
  客户端/服务端 typecheck 通过；离线 `verify` 全绿。**Playwright 为 env 门控、不进 CI**（与 Phase 7 REQ-006 同例），
  需起服+客户端后 `WX_E2E=1 npx playwright test e2e/reputation.spec.ts` 生成 `evidence/phase-8/playwright/*.png`。

## 红线遵循
- LLM/视觉模型**永不直接改权威声望**：声望只由"事件类型→delta"纯映射得到（`WX-SEC-REQ-001`）。
- `reputation` 为**附加表**；`memories`/`character_wallets`/`quests`/`quest_progress`/`vendor_stock` 既有表与
  Phase 0–7 行为**零改动零放宽**（默认参数 0/中性使 Phase 3 购买、Phase 7 接取逐字不变；既有测试全绿）。
- 买/卖/完成任务在**既有单事务**内更新声望 + 追加事件；端点仍 `getControlledBy` 守门；声望落库、**重启恢复**。
- 离线 `npm run verify` 无 key 无外网全绿；Playwright env 门控不进 CI；不提交密钥/绝对路径；不删 upstream LICENSE。
