# Spec 016 — Phase 16（活小镇·第一步）：NPC 作息计划层（让 NPC 过日子）

状态：approved（2026-07-03，实现中）
关联：docs/living-town-plan.md（§4.1 移动 / §4.5 生存压力 / §4.6 自定唤醒与事件订阅 / §5 第一步）、
ADR-0014（自由智能体大脑）、spec/014（free-agent brain）、spec/009（autonomy）、spec/004（economy）、spec/005（needs）。
借鉴：斯坦福 Generative Agents（`persona/cognitive_modules/plan.py` 的「日计划 broad-strokes → 分段分解 → 仅重排未来段」思想，Apache-2.0，改写为 TS，不复制代码）；
a16z AI Town（`convex/aiTown/agent.ts` 的 wakeup 节流与 operation 调度模式，MIT，搬运处标注）。

背景：`CharacterState.dailyPlan` 字段与 `DailyPlan`/`PlanItem` 类型（`server/src/types/character.ts:116-127`）
已定义完整但恒为 `null`，全仓库无 planner；NPC 现有移动仅为 `agent-brain/decision/fallback.ts` 的
`wanderDestination` 随机游走（无作息、无目的地）。`simulation-engine.ts` 在门控开时对每空闲 NPC
每 tick 走一次 `stepAiBrain`→`decide()`（在线时是 per-tick 一次 LLM 的成本黑洞）。本 Phase 让每个 NPC
按职业作息「过日子」：每游戏日排一份五段计划、按当前时段的地点走 plan-follow 移动、被打断只重排未来段、
自定唤醒把 per-tick 慎思降级为唤醒制、按订阅集过滤感知、生存压力（钱/体力）零 LLM 改写计划。

## 红线（本 Phase 全程有效）

- **门控关时行为逐字节不变（硬红线）**：`WX_AGENT_BRAIN !== "1"` 时全部新代码为完全 no-op——
  `stepAiBrain` 早返回、planner 从不被调用、per-tick 慎思降级不生效。内置世界 5 tick / seed 12345
  基线（`test/baseline.test.ts`）与门控关的既有全部测试逐字段一致。
- **确定性可复现**：离线（无 LLM）排计划=纯模板；计划种子=`hash(世界种子 + 角色id + 游戏日)`，
  同种子两次运行 N 游戏日 → dailyPlan 与行踪事件序列逐字段一致。禁挂钟时间、禁未播种随机进入
  计划/移动的权威状态。
- **`WX-SEC-REQ-001`**：LLM 永不直改权威状态。在线个性化只调整活动描述/顺序、不得发明地点；
  校验失败回落模板；所有移动经既有 `intent-bridge`（`move_to` 意图）落库，不绕过。
- **生存压力零 LLM**：读钱包/体力（既有 economy/needs 状态）用规则改写计划，不调用任何模型。
- **离线全绿**：`npm run verify` 无 key 无外网全绿；LLM 路径 env 门控、可降级、不泄漏 key、不进 CI 字节断言。
- **既有表零破坏**：`dailyPlan` 列已存在（`character_states.daily_plan`），只写不加列不改结构。
- 不得 `.skip`/`.only`/删测试制造通过；修 bug 先加复现测试。

## Requirements

### WX-PLAN-REQ-001 — 职业作息模板（离线确定性）

`server/src/agent-brain/planning/` 新增职业作息模板库：按角色 `role` 关键词映射到模板
（酒保/摊主/工头/技师/船工 + 通用兜底），每个模板 = 五段 `PlanItem`（period ∈
{morning,midday,afternoon,evening,night}；含活动标签、地点类型、是否「闲逛块」）。地点从世界图
（`worldManager` 的 locations / mainAreaPoints / 角色 `preferredLocations`/`anchor`）解析，**不写死坐标**；
无 mainAreaPoint 图的世界回落到 location 语义。模板选择与「闲逛块」内随机游走均 seeded
（`hash(worldSeed + characterId + gameDay)`）。纯函数、不写库、不读挂钟、不调 LLM、永不抛。

**WX-PLAN-AC-001（量化）**：
1. 给定同一 `(role, worldSeed, characterId, gameDay, 可解析地点集)`，`buildDailyPlanTemplate()`
   返回逐字段一致的五段 `DailyPlan`；两次调用 `toEqual`。
2. 五段齐全：`items` 恰含 morning/midday/afternoon/evening/night 各一，顺序固定。
3. 角色化正确：role 含「酒」类（酒保/酒吧）→ evening/night 段地点解析为酒吧/店类且 `activityTag`
   为营业类；role 含「摊/市」→ evening 段为夜市摊类；未知 role → 通用兜底模板（不抛、五段齐全）。
4. 至少一段为「闲逛块」（`wander:true`），其地点半径内游走由 seed 决定、可复现。
5. 纯函数证明：不触 DB（无 `getDb`）、不读 `Date.now`、不调 `Math.random`（仅用注入 seed 的 PRNG）。

### WX-PLAN-REQ-002 — 每日计划生成与持久化

每游戏日开始（`didAdvanceDay` 后 / 首次进入某日）为每个非被控 NPC 填充 `dailyPlan`：离线=纯模板
（REQ-001）；在线（env 门控 + 注入 `DailyPlanClient`）=模板 + 每 NPC 每游戏日 **恰 1 次** LLM
个性化调用（新 taskType `daily_plan`，走注入的 client 接口、不改 LLM provider 内部）。LLM 输出仅允许
调整每段 `plan`（活动描述）与段落顺序，**不得发明新地点**（location 只能取模板已解析的地点集）；
校验失败/异常回落纯模板。结果序列化写入 `character_states.daily_plan`（`updateCharacterState`），
可经既有重放/重启恢复。

**WX-PLAN-AC-002（量化）**：
1. 门控关：planner 从不被调用，`daily_plan` 列保持 `null`（基线不变）。
2. 门控开 + 无 client（离线）：每 NPC 的 `daily_plan` 被写为纯模板 JSON；同 seed 两次运行逐字段一致；
   `fetchCalls === 0`。
3. 门控开 + 注入 mock `DailyPlanClient`：**每 NPC 每游戏日恰 1 次** `daily_plan` 调用（mock 计数断言）；
   6 NPC 跑 1 游戏日 → `daily_plan` 调用数 == 6。
4. LLM 越权兜底：mock client 返回含「发明的地点」或非法结构 → 该 NPC 回落纯模板（location 仍在模板地点集内），不抛。
5. 持久化：写入后 `getCharacterState(id).dailyPlan` 可反序列化回等价 `DailyPlan`。

### WX-PLAN-REQ-003 — plan-follow 移动（替换随机游走）

`WX_AGENT_BRAIN=1` 时，`stepAiBrain` 的移动决策由「按当前时段 `PlanItem` 的地点生成 `move_to` 意图」
替换纯随机 wander：解析当前 tick 所属 period → 取该段地点目标坐标（mainAreaPoint 坐标，或无图时的
location 语义位置）→ 经既有 `dispatchIntent({kind:"move_to"})` 落库。「闲逛块」段 = 目标地点半径内
seeded 随机游走；到位后停留在该区域（不再远游）。不改 `intent-bridge`、不绕过其 walkable/边界校验。

**WX-PLAN-AC-003（量化）**：
1. 门控开、NPC 有 dailyPlan：某段非闲逛块时，`decidePlanMove()` 产出的 `move_to` 目标等于该段解析地点
   （或朝其方向）；同 seed 两次一致。
2. 作息符合性：酒保类 NPC 在 evening/night 段的目标地点为酒吧/店类；摊主类在 evening 段目标为夜市摊类。
   （行踪事件断言：连续 N tick 后其权威位置落在目标地点半径内。）
3. 闲逛块段：目标在该地点半径内、由 seed 决定、可复现；非闲逛块段目标为固定地点。
4. 无 dailyPlan（或解析不到地点）时**安全回落**到既有 `deterministicDecision` wander（不抛、不卡死）。

### WX-PLAN-REQ-004 — 只重规划未来（被打断后）

NPC 被对话/事件打断后，只重排「当前时段之后」的段落，不动已过去/当前段（镜像 GA
`generate_new_decomp_schedule` 的 start_hour 截断思想）。离线=规则重排（纯函数）；在线=每次打断 ≤1 次
`daily_plan` LLM 调用。连续失败（如地点不可达）先规则修复（换最近可达点），**不升级 LLM**。

**WX-PLAN-AC-004（量化）**：
1. `replanFuture(plan, currentPeriod, ...)` 返回的计划中 currentPeriod 及之前段落**逐字段不变**，
   只有其后段落可能变化；同 seed 可复现。
2. 地点不可达时规则修复：`repairUnreachable()` 把该段地点换成最近可达点（不调 LLM、不抛）；
   连续 3 次不可达仍只用规则修复、不升级模型（调用计数断言 LLM 调用数不因不可达而增加）。
3. 门控关：不触发（no-op）。

### WX-PLAN-REQ-005 — 自定唤醒（per-tick 慎思降级为唤醒制）

决策输出附 `nextWakeAt`（默认=下一段落边界 tick）。`WX_AGENT_BRAIN=1` 时 `simulation-engine`
只在「到达唤醒时间 / 被事件打断 / 收到对话邀请」时对该 NPC 调用慎思（decide/replan），其余 tick 走
**免费** plan-follow（零 LLM）。**per-tick 对每空闲 NPC 一次 decide 的旧行为在门控开时降级为上述唤醒制**。
`WX_AGENT_BRAIN` 关时行为与现在**完全一致**（硬红线）。搬运 AI Town wakeup 节流思想（标注来源）。

**WX-PLAN-AC-005（量化）**：
1. 门控关：调用路径与现在逐字节一致（既有 `brain-sim.test.ts` 门控关用例仍全绿）。
2. 门控开 + 注入 mock LLM client：6 NPC 跑 1 游戏日（96 tick）→ 慎思类 LLM 调用（`daily_plan`
   + 唤醒慎思）总数 **≤ 250 次/游戏日**（llm 调用计数 / mock 计数实测）。
3. 唤醒制生效：未到 `nextWakeAt`、未被打断、未收到邀请的 NPC 在该 tick **不触发** LLM 慎思
   （mock 计数在这些 tick 不增长），但仍产生 plan-follow 移动（免费）。
4. 到达段落边界 tick → 触发一次慎思（下一段计划/唤醒时间刷新）。
5. **引擎层 per-tick `reactive_decision` 同受唤醒制约束**：门控开时，`simulation-engine` 的
   `buildTickIntents`（`DecisionMaker.makeDecision`，taskType=`reactive_decision`）只对本 tick
   被唤醒（stepAiBrain 判定 deliberate=true）的 NPC 调用；免费 plan-follow tick 的 NPC 跳过——
   门控开跑 48 tick，每 NPC 的非 `plan_segment` `action_start` 事件数 < tick 数的一半
   （旧行为≈每 tick 一条）。门控关：该过滤不生效，引擎行为与现在完全一致（硬红线）。

### WX-PLAN-REQ-006 — 事件订阅（感知过滤）

每 NPC 的订阅集 = 自身当前所在地点 + 工作地点 + 自身卷入的事件（actor/target 含自身）。喂给决策的
感知事件按订阅集过滤裁剪（关系/熟人维度留作第二步，本 Req 只留 `subscriptionFor()` 接口 + 地点/卷入过滤）。
纯函数、可测、不改权威状态。

**WX-PLAN-AC-006（量化）**：
1. `subscriptionFor(npc)` 至少含其当前 location 与工作地点 id。
2. `filterPerceivedEvents(events, subscription)` 只保留：地点 ∈ 订阅地点集，或 actor/target == 自身的事件；
   其余被裁剪（断言裁剪前后计数与内容）。
3. 关系维度留接口：`subscriptionFor` 暴露可扩展的 `relatedCharacterIds` 参数（当前传空数组，行为等价）。

### WX-PLAN-REQ-007 — 生存压力接动机（零 LLM）

排计划/重排时读角色钱包（`economy-store.getGold`）与体力（`needs-store.getNeedsRow` + `settleNeeds`）：
钱 < 阈值 → 在计划中插入/前移「工作块」；体力 < 30 → 晚间段活动改为「回家休息」。阈值集中在
`planning/survival-constants.ts` 可调。全程零 LLM。

**WX-PLAN-AC-007（量化）**：
1. gold < `LOW_GOLD_THRESHOLD` → 生成/改写后的计划至少含一段 `activityTag` 为工作类（且相对无压力模板
   工作段数不减少 / 前移）；gold 充足时不插额外工作块（对照断言）。
2. stamina < `LOW_STAMINA_THRESHOLD`（=30）→ evening 段被改为休息类（地点=家/住所类，`activityTag`=rest）。
3. 阈值取自 `survival-constants.ts`；改阈值即改行为（用不同阈值断言分叉）。
4. 零 LLM：该改写路径不产生任何 `daily_plan` 调用（mock 计数不增）。

### WX-PLAN-REQ-009 — 多图世界地点解析 + 坐标校验 + 留在当前区域回落（真机 bug 修复）

背景（2026-07-03 真机冒烟）：structure-play 为多图世界（`maps[]`，顶层无 `worldSize`/`mainAreaPoints`/
根 tmj），`getWorldSize()` 为 null → `stepAiBrain` 的 bounds 退化为 32×32 → 计划解析不到坐标时回落的
全局 wander 把全部 NPC 逐 tick 搬到各图 (1..30)² 原点角落——系统性坐标退化。

修复约束：
1. 地点解析必须**按 NPC 所在图**取数：`getCharacterMapId(id)` → `getMapById(mapId)` 的 per-map
   `mainAreaPoints`/`worldSize`/`walkableGrid`；单图世界继续用全局（行为不变）。
2. 解析出的坐标必须**逐一校验**：整数像素、在该图 `worldSize` 界内、`isPixelWalkable`（读该图
   walkable grid）通过；任一不过 → 视为未解析（该段无坐标目标）。
3. 未解析/校验失败的回落 = **留在当前区域 wander**：以 NPC 当前权威位置为圆心、`WANDER_RADIUS_PX`
   半径内 seeded 随机游走（clamp 到该图界内 + walkable 校验，多次 seeded 尝试后仍无 → 不产生移动意图）。
   **绝不输出退化坐标**（不得用全局 32×32 兜底 bounds 产生跨图/原点目标）。
4. 跨图地点当前不支持 → 一律解析回本图（resolver 只读本图数据，天然满足）。

**WX-PLAN-AC-009（量化）**：
1. 复现测试：与 structure-play 同构的多图 fixture（≥2 图、每图 1024×1024、per-map mainAreaPoints、
   顶层无 worldSize/mainAreaPoints）+ `WX_AGENT_BRAIN=1` 跑 ≥48 tick：**没有任何 NPC 的权威位置
   落在距原点 <64px 处**（除非其合法解析地点本就在原点 64px 内——fixture 中不存在）。
2. 已定位 NPC 的 plan-follow 目标坐标 ∈ 其所在图界内且 walkable。
3. 解析失败时（该图无点/坐标非法）：不产生越出当前邻域的移动意图（留在当前区域），不向原点收敛。
4. 门控关基线不变（既有全部测试 0 破坏）。

### WX-PLAN-REQ-010 — 计划段落事件（日记数据源）

plan-follow 的作息活动必须产生可观测事件，供 `GET /api/diary`（数据源 `action_start`/`action_end`
事件 + `data.actionName`）展示"上午去了市场"类条目。约束：
1. 复用**既有**事件类型 `action_start`/`action_end`（不发明新 schema）：NPC 进入新计划段落时追加
   `action_start`（`data.actionType="plan_segment"`、`data.actionName`=该段 `plan` 文案、
   `data.period`、`data.location`=解析地点、tags 含 `plan`+`brain`），上一段落同 tick 追加 `action_end`。
2. 只在门控开且该 NPC 有 dailyPlan 时产生；门控关零事件（基线不变）。
3. 确定性：事件序列只依赖 tick/段落边界与计划内容（同 seed 两跑一致，id 除外）。

**WX-PLAN-AC-010（量化）**：
1. 门控开跑跨 ≥1 个段落边界：每 NPC 产生 ≥1 条 `action_start`（`data.actionType="plan_segment"`），
   跨边界后产生对应 `action_end`，`data.actionName` 等于对应段落 `plan` 文案。
2. 这些事件满足日记作息节的数据契约（`type=action_start/action_end` + `actorId` + `data.actionName`）。
3. 门控关：零 `plan_segment` 事件。

### WX-PLAN-REQ-008 — 反思阈值对齐斯坦福值

`server/src/agent-brain/memory/scoring.ts` 的 `REFLECTION_IMPORTANCE_THRESHOLD` 由 500 下调为 **150**
（docs/living-town-plan.md §6 定的斯坦福累计 importance 触发值），使反思在合理累计后触发而非几乎不触发。

**WX-PLAN-AC-008（量化）**：
1. `REFLECTION_IMPORTANCE_THRESHOLD === 150`。
2. 累计 importance ∈ (150, 500) 的语句集：`shouldReflect()` 返回 `true`（旧阈值下为 false 的用例现为 true）。
3. 门控关时反思仍不写回（离线无 client → 纯 gate、零写入），基线不变（既有反思接线测试全绿）。

### WX-PLAN-REQ-016 — 个人目标驱动的"奔忙"日程段（人物支线感）

**背景（用户反馈）：** NPC 目前只按职业模板过日子，天天一个样，缺乏"这个人自己有点事在忙"的感觉。
用户决策：给每个 NPC 一条个人目标（`CharacterProfile.personalGoal`，`WX-STORY-REQ-004` 在造世界时生成，
结构为 `{ text, type: 'fetch'|'deliver'|'talk', itemName?, targetId? }`，`WX-QUEST-REQ-012` 据此派生一条
专属支线任务），本 REQ 让这条目标也偶尔体现在日程上——不是每天，隔几天 NPC 会"为这件事奔忙"一趟。

**描述：** 新纯函数 `shouldPursueGoalToday(characterId, gameDay, worldSeed, everyNDays = 4): boolean`
（新文件 `server/src/agent-brain/planning/goal-errand.ts`，镜像 `convergence.ts` 的
`shouldConverge` 写法：`hashString` 组合 `worldSeed|characterId|gameDay` 取模 `everyNDays`，
纯函数、无随机、同输入同输出）。当返回 `true` 且该 NPC 的 profile 有 `personalGoal` 时，
`applyGoalErrandOverride(template, personalGoal)`（同文件，纯函数，镜像 `applyConvergenceNarrowing`
的写法）把当天模板里**已标记 `wander:true` 的那一段**（每个职业模板固有的"闲逛/社交"段，见
`WX-PLAN-REQ-001`）替换为：
`plan: "为「${personalGoal.text}」奔忙"`、`activityTag: "goal"`（`planning/types.ts` 的
`ActivityTag` 新增此值）、`placeKind`：`personalGoal.type==='fetch'` → `"market"`；
`personalGoal.type==='deliver'` → `"market"`；`personalGoal.type==='talk'` → `"public"`；
`wander` 保持 `true`（仍是可闲逛段，只是文案/标签换了，坐标解析逻辑完全复用，不新增地点解析代码）。
接入点：`daily-plan.ts`（或 `templates.ts` 导出的组装函数）里，在 `applyConvergenceNarrowing`/
`applyAwayFromHomeOverride` 之后追加调用（同一条链上再加一环，不改前面几环的行为）。
`activity-labels.ts`（`WX-ACT-REQ-001`，spec/028）新增 `goal: "为心事奔忙"` 文案；客户端
`activity-emoji.ts` 新增对应 emoji（如 🎯）。无 `personalGoal` 的角色（旧世界/未生成该字段）
完全不受影响——`shouldPursueGoalToday`/`applyGoalErrandOverride` 在 `personalGoal` 为空时直接
返回原模板，逐字节不变。

**WX-PLAN-AC-016（量化）：**
1. `shouldPursueGoalToday` 纯函数、确定性：同 `(characterId, gameDay, worldSeed)` 两次调用结果一致；
   对固定 `characterId`/`worldSeed`，`gameDay` 取值 0..N-1（N 足够大，如 40）时命中比例落在
   `1/everyNDays` 的合理误差范围内（非退化为恒真/恒假）。
2. 命中当天：`applyGoalErrandOverride` 只改动原 `wander:true` 的那一段（其余四段字段逐一比对
   与不应用时完全一致），该段 `activityTag==='goal'`、`plan` 含 `personalGoal.text`、`placeKind`
   符合上表映射、`wander` 仍为 `true`。
3. 未命中当天，或该 NPC 无 `personalGoal`：产出模板与不接入本 REQ 前逐字节一致（回归断言）。
4. 端到端：`WX_AGENT_BRAIN=1` 跑数个游戏日，某个带 `personalGoal` 的 NPC 至少命中一次"奔忙"段，
   期间 `character_states.plan_activity_label`（`WX-ACT-REQ-002`）在该段变为"为心事奔忙"。

**测试映射：** WX-PLAN-TEST-016（`test/goal-errand.test.ts` 纯函数 + `test/plan-daily.test.ts`/
`test/plan-sim.test.ts` 追加接入回归）。
**证据要求：** 纯函数确定性/命中率单测 + 段落替换字段级单测 + 端到端 `plan_activity_label` 变化断言。

## 验收与证据

- 新测试：`test/plan-template.test.ts`（REQ-001/007/008 纯函数）、`test/plan-daily.test.ts`
  （REQ-002/003/004 计划生成/移动/重排 + mock client 调用计数）、`test/plan-sim.test.ts`
  （REQ-005/006 唤醒制 + 订阅过滤 + 门控关基线不变 + ≤250 调用/日）、`test/plan-multimap.test.ts`
  （REQ-009/010 多图坐标不退化复现 + 计划段落事件）。
- 全量门禁：`npm run verify` 无 key 离线全绿；`npm test` 全绿（门控关既有测试 0 破坏）。
- 调用计数实测记入证据（6 NPC / 1 游戏日 daily_plan 调用数、慎思总调用数）。

## 待加追踪矩阵条目（harness/requirement-traceability.json，本 spec 不直接编辑，汇报待加）

WX-PLAN-REQ-001..008，各 status=implemented，acceptanceCriteria=WX-PLAN-AC-00x，
tasks=TASK-P16-001..008，tests=WX-PLAN-TEST-001..003。
WX-PLAN-REQ-016（2026-07-04 追加，个人目标驱动的奔忙日程段），tests=test/goal-errand.test.ts。
