# spec/008 — Phase 8：声望 / 后果（Reputation & Consequences）

- 状态：approved（规划）→ 实现中
- 关联：ADR-0008、`tasks/phase-8.yaml`、`harness/requirement-traceability.json`
- 前置：Phase 0–7（自由移动 / 多图 / 经济 / 需求 / 精美地图 / 无缝大世界 / 任务）已 verified
- 红线（沿用全程）：`WX-SEC-REQ-001`——**LLM / 视觉模型永不直接改权威状态**；所有权威变化经
  明确命令/动作 + 纯规则校验 + 单事务 + 领域事件落库。

## 0. 背景与目标

经济（Phase 3）、任务（Phase 7）已让玩家与 NPC 之间发生**有后果的交互**（买卖、完成委托），
且这些交互已天然在 NPC 记忆里留痕（"X 帮我完成了…"、"把炊饼卖给了 X"）。
Phase 8 在此之上引入**声望（reputation）**：把"你对某 NPC 做过什么"沉淀为一个**有向、确定性、落库、
可见、重启恢复**的数值，并让它对**价格 / 态度 / 是否帮你**产生**可观测的不同后果**。

**核心出口**：同一行为（如向某摊主购买、完成某 NPC 的委托）对"记得你/欠你人情"的 NPC 与
**陌生 NPC（零声望）**产生**可观测的不同反应**——价格更低、态度层级更友好、低声望时拒绝托付委托；
声望落库、重启恢复；非法/越界被拒、状态不变；离线 `verify` 全绿。

**非目标（不在本期）**：阵营/群体声望传播、声望随时间衰减、战斗/盗窃等负面来源的真实触发
（仅在规则里预留负值通道，本期不接线）、AI 之间相互声望影响其自主决策（Phase 9+）。

## 1. 声望模型（确定性、纯规则）

- 声望是 **有向分值** `reputation(holderId 对 towardId) = score`：
  `holderId`（持有者，通常是 NPC）对 `towardId`（对象，通常是被控玩家角色）的好感。
- `score` 为**整数**，钳制于 `[-100, 100]`；**缺省（无记录）即 0**（陌生=中性）。
- 声望层级（tier，阈值固定、可量化）：
  - `score ≥ 25` → `friendly`（友好）
  - `score ≤ -25` → `wary`（戒备）
  - 其余 → `neutral`（中立）
- **更新规则**为纯函数 `resolveReputationDelta(eventType) → delta`（确定性映射，**不经 LLM**、
  无挂钟、无随机）：

  | 事件类型 | delta | 说明 |
  |---|---|---|
  | `quest_completed` | `+15` | 玩家替该 NPC 完成委托（最强正向） |
  | `npc_goods_sold` | `+3` | 玩家向该 NPC 购买一次（NPC 赚到钱） |
  | `npc_goods_bought` | `+1` | 玩家把物品卖给该 NPC |
  | 其它 | `0` | 不影响声望 |

  （负向来源——战斗伤害、盗窃——预留为未来 delta，本期映射为 `0`，不接线。）
- 累积：`newScore = clamp(oldScore + delta, -100, 100)`。

## 2. 后果（确定性、可观测、有界）

### 2.1 价格（buyer 向 seller 购买）
- 由 **seller 对 buyer** 的声望调价（卖家越喜欢买家，给的价越低）。
- 纯函数 `adjustUnitPrice(basePrice, score) → effectivePrice`：
  - `factor = clamp(1 - score * 0.004, 0.6, 1.4)`
  - `effectivePrice = max(1, round(basePrice * factor))`
- 性质（可量化、可测）：
  - `score = 0` → `effectivePrice == basePrice`（**Phase 3 行为逐字不变**）。
  - `score` 越大 `effectivePrice` 单调不增；`score` 越小单调不减。
  - `friendly`（`score ≥ 25`）→ `factor ≤ 0.9`，单价**有折扣**（`basePrice ≥ 2` 时严格更低）。
  - `wary`（`score ≤ -25`）→ `factor ≥ 1.1`，单价**有加价**。
  - 有界于 `[0.6, 1.4] × basePrice`，整数、`≥ 1`。

### 2.2 态度（可见层级）
- 声望层级 `friendly / neutral / wary` 经 `GET /api/reputation` 与商铺/人物面板**对外暴露**，
  并附固定中文标签（友好 / 中立 / 戒备）；高/低声望由此**可观测不同反应**。

### 2.3 是否帮你（委托门控）
- 接取委托时增加门控：当 **giver 对 actor** 为 `wary`（`score ≤ -25`）→ 拒绝接取，错误码
  `low_reputation`（"委托人对你戒备，不愿托付"）。
- `score = 0`（陌生）= `neutral` → **照常可接**（**Phase 7 接取行为逐字不变**）。

## 3. 持久化（附加表、重启恢复）

- 新增**附加表** `reputation(holder_id, toward_id, score, updated_day, updated_tick, updated_at)`，
  主键 `(holder_id, toward_id)`；写入 `db.ts` 的 `SCHEMA_SQL`（`CREATE TABLE IF NOT EXISTS`）。
- `memories` / `character_wallets` / `quests` / `quest_progress` / `vendor_stock` 等**既有表零改动零放宽**。
- 缺省（无行）读为 `0`；运行期累积写入世界 timeline DB；**关库重开后分值不变**（再加载不重置）。
- 声望**从 0 起**累积（不从记忆 `emotionalValence` 预派生，避免与事件累积重复计分；保持对照清晰）。

## 4. 事件驱动累积（命令 + 规则 + 单事务 + 事件）

- 在既有命令路径的**同一事务内**，落库主变化后调用声望更新：
  - `POST /api/buy` 成功 → `holder = npcId(卖家)`、`toward = buyerId`、`npc_goods_sold` → `+3`。
  - `POST /api/sell` 成功 → `holder = npcId`、`toward = sellerId`、`npc_goods_bought` → `+1`。
  - `completeQuest` 成功 → `holder = quest.giverId`、`toward = actorId`、`quest_completed` → `+15`。
- 每次非零更新追加 `reputation_changed` 领域事件
  `{ actorId: towardId, targetId: holderId, data: { holderId, towardId, sourceType, delta, scoreBefore, scoreAfter } }`。
- LLM **不参与**声望裁定（纯规则映射）；既有 `npc_goods_sold` / `npc_goods_bought` / `quest_completed`
  事件与 NPC 记忆**保持不变**（声望是独立附加沉淀）。

## 5. 可见（客户端）

- 新增 `GET /api/reputation?holderId=&towardId=` → `{ holderId, towardId, score, tier, label }`。
- `GET /api/vendor/:npcId?buyerId=` 响应**附加**（向后兼容）：`reputation: { score, tier, label } | null`，
  且每件货附 `effectiveUnitPrice`（= 对该 buyer 的实收单价）。
- 客户端 `ShopPanel` 显示当前买家对该 NPC 的声望层级 + 分值（`data-testid="shop-reputation"`），
  货架显示**实收价**（折后/加价后），有折扣时同时标注原价。
- Playwright 自动截图为 UI 证据（env 门控 `WX_E2E=1`，不进 CI）。

---

## Requirements

### WX-REP-REQ-001 声望模型与确定性更新规则
纯模块 `server/src/core/reputation.ts` 提供：`resolveReputationDelta(eventType)`（§1 映射表，逐值精确）、
`clampReputation(score)`（钳于 `[-100,100]` 取整）、`reputationTier(score)`（阈值 ±25）、
`reputationLabel(tier)`（固定中文标签）、`adjustUnitPrice(basePrice, score)`（§2.1）。
全部纯函数、确定性（同输入逐字段一致）、零 IO、零 LLM、无挂钟/随机。

**验收 WX-REP-AC-001**：
- `resolveReputationDelta` 对 `quest_completed/npc_goods_sold/npc_goods_bought` 分别返回 `15/3/1`，
  其它类型返回 `0`。
- `clampReputation(120)=100`、`clampReputation(-130)=-100`、`clampReputation(3.7)=3`。
- `reputationTier`：`25→friendly`、`24→neutral`、`-25→wary`、`-24→neutral`、`0→neutral`。
- `adjustUnitPrice(base,0)===base`；对固定基准价，`score` 增大结果单调不增；`friendly` 折扣、
  `wary` 加价、结果整数且 `≥1`、落在 `[0.6,1.4]×base`（四舍五入边界）。
- 测试 `test/reputation-rules.test.ts` 全过。

### WX-REP-REQ-002 声望持久化（附加表、重启恢复）
新增 `reputation` 表（§3）+ `server/src/store/reputation-store.ts`：`getReputation(holder,toward)`（缺省 0）、
`getReputationsToward(toward)` / `getReputationsHeldBy(holder)`（列举）、`setReputation(...)`、
`bumpReputation(holder,toward,delta,time) → newScore`（读-加-钳-写）。既有表零改动。

**验收 WX-REP-AC-002**：
- 全新库 `getReputation('a','b') === 0`（无行即中性）。
- `bumpReputation('a','b',+15,t)` 返回 `15` 并落库；再 `bumpReputation('a','b',+90,t)` 钳为 `100`；
  `bumpReputation('a','b',-300,t)` 钳为 `-100`。
- **重启恢复**：写入若干声望 → 关库 → 重开同一文件 → 分值逐条一致（不被重置/重播种覆盖）。
- 既有 `character_wallets/quests/...` 表结构与行为不变（结构断言 + Phase 3/7 测试仍绿）。
- 测试 `test/reputation-store.test.ts` 全过。

### WX-REP-REQ-003 事件驱动累积（单事务 + reputation_changed，LLM 不参与）
在 `POST /api/buy`、`POST /api/sell`、`completeQuest` 的既有事务内，落库主变化后经
`server/src/services/reputation-service.ts` 的 `applyReputationForEvent(...)` 更新声望并追加
`reputation_changed` 事件（§4）。`reputation_changed` 加入 `SimEventType`。

**验收 WX-REP-AC-003**：
- 一次合法 `/api/buy`：`reputation(seller→buyer)` 增加 `3`，且落库 1 条 `reputation_changed`
  事件（`data.delta=3`、`scoreBefore/scoreAfter` 正确）；既有 `npc_goods_sold` 事件与卖家记忆不变。
- 一次合法 `completeQuest`：`reputation(giver→actor)` 增加 `15`，落库 `reputation_changed`；
  既有 `quest_completed` 事件与给予者记忆不变。
- 声望更新与主变化在**同一事务**（主变化失败则声望不变；用非法买卖断言零声望变化）。
- 不存在任何"LLM 输出直接写 reputation"路径（reputation 只由纯规则映射事件类型得到）。
- 测试 `test/reputation-accumulate.test.ts` 全过。

### WX-REP-REQ-004 价格后果（resolveBuy 调价 + vendor 端点实收价）
`resolveBuy` 增可选入参 `reputationScore`（seller→buyer，默认 0），用 `adjustUnitPrice` 计算实收单价；
返回结构附 `basePrice`/`effectiveUnitPrice`。`POST /api/buy` 传入当前声望按实收价结算；
`GET /api/vendor` 对 buyer 返回 `reputation` 与每件货 `effectiveUnitPrice`。

**验收 WX-REP-AC-004**：
- `score=0`：`/api/buy` 与 Phase 3 完全一致（买家金币恰好 `-basePrice×qty`；既有 `economy-buy` 测试不变）。
- 把 `reputation(seller→buyer)` 设为 `friendly`（如 `+40`）→ `/api/buy` 实收单价 `< basePrice`
  且买家金币按实收价扣减（端点前后对照）。
- 设为 `wary`（如 `-40`）→ 实收单价 `> basePrice`。
- `GET /api/vendor?buyerId=` 返回的 `reputation.tier` 与 `goods[].effectiveUnitPrice` 与上面一致。
- 仍守原校验（不同图/超距/存货不足/钱不够/未被控）→ 调价不绕过任何既有拒绝。
- 测试 `test/reputation-buy.test.ts` 全过。

### WX-REP-REQ-005 态度暴露 + 委托门控（低声望拒绝帮你）
新增 `GET /api/reputation?holderId=&towardId=`（§5）。`resolveAcceptQuest` 增可选入参
`giverReputationTowardActor`（默认 0），`wary` 时返回 `low_reputation`；`acceptQuest` 服务读取
当前声望传入；`/api/quest/accept` 把 `low_reputation` 映射为 409。

**验收 WX-REP-AC-005**：
- `GET /api/reputation` 返回 `{score,tier,label}`，缺省返回 `0/neutral/中立`。
- `reputation(giver→actor) ≤ -25` → `/api/quest/accept` 返回 `409 low_reputation`，且该任务进度不变（仍 offered/未接）。
- `score = 0`（陌生）→ 接取**照常成功**（Phase 7 接取流程逐字不变；既有 `quest-flow` 测试仍绿）。
- 门控只作用于接取；完成（已接取的）不被本门控影响。
- 测试 `test/reputation-gate.test.ts` 全过。

### WX-REP-REQ-006 可见（客户端商铺面板声望 + 实收价）
`ShopPanel` 显示当前买家对该 NPC 的声望层级 + 分值，货架显示实收价（有折扣标原价）；
经 `GET /api/vendor` 的新增字段渲染。Playwright 自动截图。

**验收 WX-REP-AC-006**：
- 接管某角色 → 打开某 NPC 商铺 → 面板出现 `data-testid="shop-reputation"`，含层级文案与分值。
- 当 `reputation(seller→buyer)` 为 `friendly` 时货架价显示为折后价（`< 原价`）。
- Playwright 截图证据存于 `evidence/phase-8/`（env 门控、不进 CI）。
- 客户端/服务端 typecheck 通过；离线 `verify` 全绿。

---

## 变更记录
- 2026-06-27：新建 spec（Phase 8 声望/后果）。声望模型/价格/门控阈值与 delta 量化定稿；
  采用"从 0 起 + 事件累积"，不做记忆预派生；reputation 为附加表，既有表零改动；
  守 `WX-SEC-REQ-001`（LLM 不裁定声望）。详见 ADR-0008。
