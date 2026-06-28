# ADR-0008 — 声望 / 后果（Reputation & Consequences）

- 状态：Accepted
- 日期：2026-06-27
- 关联：spec/008、`tasks/phase-8.yaml`、ADR-0004（经济）、ADR-0007（任务）、`WX-SEC-REQ-001`

## 背景

Phase 3（经济）与 Phase 7（任务）已让玩家与 NPC 间产生有后果的交互，并在 NPC 记忆中留痕。
Phase 8 要把"你对某 NPC 做过什么"沉淀成**有向、确定性、落库、可见、重启恢复**的声望，并让它
对**价格 / 态度 / 是否帮你**产生**可观测的不同后果**，且全程不破坏既有能力、守架构红线。

## 决策

### D1：声望 = 有向整数分值，从 0 起，事件驱动累积（不经 LLM）
`reputation(holder→toward) ∈ [-100,100]`，缺省 0。更新由**纯函数** `resolveReputationDelta(eventType)`
把领域事件类型映射为有界 delta（`quest_completed +15`、`npc_goods_sold +3`、`npc_goods_bought +1`、
其它 0），`newScore = clamp(old + delta)`。LLM 永不写声望（守 `WX-SEC-REQ-001`）。

**为何从 0 起而非由记忆 `emotionalValence` 预派生**：预派生会与"事件累积"对同一行为重复计分，
且使确定性对照（陌生 vs 老主顾）变模糊。从 0 起 + 事件累积语义最清晰、最易测、最易复现。
（预派生留作未来可选增强，见"后果/替代方案"。）

### D2：后果走既有命令 + 纯规则，附加而非改写
- **价格**：`resolveBuy` 增可选 `reputationScore`，用纯函数 `adjustUnitPrice(base,score)` 算实收价；
  `score=0` 时恒等于基准价 → Phase 3 逐字不变。
- **门控**：`resolveAcceptQuest` 增可选 `giverReputationTowardActor`，`wary` 时拒（`low_reputation`）；
  默认 0 = 中性 = 放行 → Phase 7 逐字不变。
- **态度**：层级经 `GET /api/reputation` 与商铺面板暴露。

所有"可选入参默认 0/中性"的设计，保证既有调用方与既有测试**零回归**。

### D3：持久化为附加表，单事务累积
`reputation` 为新 `CREATE TABLE IF NOT EXISTS`，既有表零改动。声望更新在 buy/sell/completeQuest
的**既有 `db.transaction` 内**完成（主变化与声望同生同灭），并追加 `reputation_changed` 领域事件。

### D4：声望更新落在 service 层，纯规则落在 core 层
- `core/reputation.ts`：纯函数（delta/clamp/tier/label/price）。
- `store/reputation-store.ts`：表读写（不依赖 LLM，过 sec-audit 静态扫描）。
- `services/reputation-service.ts`：`applyReputationForEvent`——读规则、写 store、追加事件；
  同步执行，被既有事务包裹即参与原子性。

## 红线遵循

- **LLM 不改权威声望**：声望只由"事件类型 → delta"的纯映射得到（`WX-SEC-REQ-001`）。
- **既有表/行为零改动零放宽**：reputation 附加表；buy/sell/quest 既有事件与记忆不变；
  默认参数使 Phase 3/7 行为逐字保持；单图/多图均适用；重启恢复。
- **端点被控守门**：买/卖/接取仍 `getControlledBy` 守门；AI 路径走模拟层同一服务/规则。
- **离线可验证**：纯规则/调价/门控/累积/重启全部确定性单测，`npm run verify` 无 key 无外网全绿；
  Playwright env 门控不进 CI；不提交密钥/绝对路径；不删 upstream LICENSE。

## 替代方案

1. **由记忆 emotionalValence 预派生初值**：更"有故事感"，但重复计分、对照模糊、确定性测试更脆。
   → 否决为默认，留作未来可选层。
2. **声望直接改 NPC 记忆而不建独立表**：把"态度"塞进记忆检索影响对话。问题：记忆是 LLM 可读写的
   软状态，作为定价/门控的权威输入会触碰 `WX-SEC-REQ-001` 且不可量化。→ 独立权威表更安全可测。
3. **按 tier 阶梯定价（friendly 固定 8 折）**：实现简单但"可观测差异"颗粒粗。→ 选线性有界 `factor`，
   单调、可量化、仍有界。
4. **声望写进 events 即真值、不建表（事件溯源重放求和）**：与既有 quest/economy 一致性更高，但每次
   读声望要重放、热路径定价代价高。→ 选物化表 + 事件审计（事件仍落库，可对账）。

## 后果

- 新增 `core/reputation.ts`、`store/reputation-store.ts`、`services/reputation-service.ts`、
  `api/routes/reputation.ts`、`reputation` 表、`reputation_changed` 事件、客户端商铺面板声望区。
- `resolveBuy` / `resolveAcceptQuest` 各加一个**默认无副作用**的可选入参。
- 未来：声望衰减、阵营/群体传播、负面来源（战斗/盗窃，接 Phase 10）、AI 用声望驱动自主决策（Phase 9+）。
