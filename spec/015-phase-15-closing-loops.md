# Spec 015 — Phase 15：闭环收口（大脑记忆闭环 + AI 任务防卡死 + 经济循环 + 提示词外部化）

状态：done（2026-07-02，离线 verify 全绿 89 files / 654 tests，evidence/phase-15）
关联：ADR-0014（自由智能体大脑）、spec/007（任务）、spec/008（声望）、spec/004（经济）、spec/006（出图）
背景：Phase 14 评审发现四个"模块已建成但闭环未合拢"的缺口：
1. agent-brain 的记忆检索（retrieval.ts，AI Town 排名数学）未注入自主对话——`step.ts` 调
   `runAutonomousConversation` 时未传 `memories`，`lifecycle.ts` 缺省 `[]`，NPC 自主对话提示词
   的 related-memories 段恒为空。
2. agent-brain 的反思（reflect.ts 纯函数）只被测试引用，未接入 tick，insight 无处写回。
3. AI 接任务后可能永久卡死：`resolveAiQuestPick` 全员字典序抢同一任务；deliver/talk 类任务 AI
   不会主动靠近目标，接了就完不成，且无放弃机制。
4. 经济只有水龙头没有下水道：商贩存量卖完不补；负向事件（combat_attack）声望映射为 0，作恶零后果。
另有一项工程债：出图链路的核心硬约束提示词散落硬编码在 .mjs 中，无版本管理。

## 红线（本 Phase 全程有效）

- **基线逐字节不变**：内置世界 5 tick / seed 12345 基线（`test/baseline.test.ts`）在所有改动后
  必须逐字段一致。所有新行为设计为"基线场景下零动作"：
  - 记忆注入/反思：门控于 `WX_AGENT_BRAIN`（默认关）→ 关门即零动作。
  - 补货：只回补"已售出"的存量且只在跨游戏日边界发生 → 基线无购买、不跨日 → 零动作。
  - 负向声望：基线无攻击/无放弃 → 零变化。
  - 任务放弃：需历经 ≥2 游戏日 → 基线 5 tick 不触发。
  - 提示词外部化：拼出的提示词字符串与抽取前**逐字符一致**。
- `WX-SEC-REQ-001`：LLM 永不直改权威状态；所有状态变化经命令/规则 + 单事务 + 事件。
- 离线 `npm run verify` 无 key 无外网全绿；LLM/embedding 路径 env 门控、可降级、不泄漏。
- 既有表零破坏：只允许附加列（ALTER TABLE ADD COLUMN，兼容旧库回填）。
- 不得用 `.skip`/`.only`/删测试制造通过；修 bug 先加复现测试。

## Requirements

### WX-BRAIN-REQ-007 — 自主对话注入相关记忆

`stepAiBrain`（`server/src/agent-brain/step.ts`）在发起自主对话前，为发起者经
`agent-brain/memory` 的 `retrieveMemories()` 检索相关记忆（queryText=受邀者姓名+地点；
`topK=3`；离线走关键词降级路径、零 fetch），将结果以 `RelatedMemory[]` 形式传入
`runAutonomousConversation` 的 `opts.memories`，使 `buildStartPrompt`/`buildContinuePrompt`
的 related-memories 段生效。`mentionsOther` 按记忆 `relatedCharacters` 是否含受邀者判定。

**WX-BRAIN-AC-007（量化）**：
1. 开门（`WX_AGENT_BRAIN=1`）+ 确定性 provider：发起者存在 ≥1 条与受邀者相关的记忆时，
   传给 LLM 替身的首条 system prompt 文本包含 `Here are some related memories` 且含该记忆
   文本；发起者无任何记忆时不含该段。
2. 检索全程零网络（测试断言 fetch 计数为 0）。
3. 关门（缺省）：`stepAiBrain` 提前返回；`test/baseline.test.ts` 通过（基线逐字段不变）。
4. 检索失败（注入抛错的 memoryManager 替身）降级为空列表，不抛、对话照常。

### WX-BRAIN-REQ-008 — 反思接入 tick（门控）

`stepAiBrain` 门控内为每个本 tick 有动作的非被控 NPC 做反思检查：取该 NPC 自上一条
tags 含 `brain_reflection` 的记忆之后的全部新记忆为 statements，`shouldReflect`（累计
importance > 500，沿用 `REFLECTION_IMPORTANCE_THRESHOLD`）为真才走反思；离线/确定性
provider 下不调 LLM（`reflect(statements, [])` → insights=[] → 不写记忆，纯门验证）；
在线路径把每条 insight 写回为 `type:"reflection"`、tags 含 `brain_reflection` 的记忆
（经既有 `memoryManager.addMemory`，importance=7）。与既有 simulation-engine 微反思/日终
反思并存（tag 隔离，互不重复消费）。

**WX-BRAIN-AC-008（量化）**：
1. 单测：statements 累计 importance ≤500 → 不触发（LLM 替身零调用）；>500 → 触发。
2. 在线替身路径：insight 写回记忆，tags 含 `brain_reflection`，可被再次检索到。
3. 关门/离线：零新增记忆；基线不变。

### WX-QUEST-REQ-008 — AI 已接任务超时放弃

`quest_progress` 附加列 `accepted_day INTEGER` / `accepted_tick INTEGER`（ALTER TABLE
兼容旧库：旧行为 NULL，NULL 视为"不超时"）。接取时写入当前 GameTime。`stepAiQuests`
中，AI（非被控）已接任务若 `当前游戏日 - accepted_day >= 2` 仍未完成 → 单事务内：
状态回 `offered` + 追加 `quest_abandoned` 事件（data 含 questId/receiverId）+ 经既有
`applyReputationForEvent` 使委托人对放弃者声望按 `resolveReputationDelta("quest_abandoned")`
变化。被控角色永不自动放弃。放弃计入 `maxPerTick` 预算。

**WX-QUEST-AC-008（量化）**：
1. 复现测试先行：AI 接一个无法完成的 deliver 任务 → 推进 2 游戏日 → 状态回 `offered`、
   `quest_abandoned` 事件落库、重启后状态与事件均恢复。
2. 未满 2 游戏日不放弃；被控角色不自动放弃。
3. 基线 5 tick 不变。

### WX-QUEST-REQ-009 — AI 分散接取（确定性）

`resolveAiQuestPick` 从"全员字典序取第一"改为：按 `fnv1aHex(aiId + "|" + questId)`
升序取第一。纯函数、无随机、同输入同输出；不同 AI 对同一 offered 列表产生分散偏好。
既有断言字典序的测试 realign 为断言新规则（本 spec 即变更记录）。

**WX-QUEST-AC-009（量化）**：
1. 单测：构造两个 AI + ≥2 个 offered 任务，两者选择不同（用哈希可分的 id 构造）；
   同一 AI 两次调用结果一致。
2. `giverId === aiId` 仍被排除；空列表返回 null。

### WX-ECON-REQ-009 — 商贩按游戏日补货

`vendor_stock` 附加列 `seed_qty INTEGER`（播种时写入初始 qty；旧库回填：NULL → 当前
qty）。新增纯规则 `resolveRestock(current, seedQty)`：`current < seedQty` → 每跨一个
游戏日边界回补 1（钳 ≤ seedQty）；`current >= seedQty` → 无动作。接线于
`simulateTick` 检测游戏日切换（沿用既有日界检测方式），对每个商贩每种货物在单事务内
执行回补并追加 `vendor_restocked` 事件（data 含 npcId/goodId/qtyBefore/qtyAfter）。
无售出（qty==seed_qty）→ 零事件零变化。存量在 vendor_stock 表 → 重启恢复天然成立。

**WX-ECON-AC-009（量化）**：
1. 买走 2 件 → 跨 1 游戏日 → qty +1、`vendor_restocked` 事件落库；再跨 1 日 → 回到
   seed 值；再跨日 → 零事件。
2. 未发生购买的商贩跨日零事件。
3. 基线 5 tick（不跨日）不变；重启后存量恢复。

### WX-REP-REQ-007 — 负向声望映射

`resolveReputationDelta` 新增：`combat_attack` → **-20**（受害者对攻击者）、
`quest_abandoned` → **-5**（委托人对放弃者）。攻击接线：`combat-service.attack` 在既有
单事务内对受害者→攻击者调 `applyReputationForEvent`（镜像 Phase 8 quest_completed 的
接线方式），产生既有 `reputation_changed` 事件。钳位 [-100,100] 沿用既有 `clampReputation`。

**WX-REP-AC-007（量化）**：
1. 一次攻击后：受害者对攻击者声望 = 原值-20（钳位内），`reputation_changed` 事件落库；
   该攻击者随后向受害者购买时按 Phase 8 公式溢价。
2. `resolveReputationDelta("quest_abandoned") === -5`；其余既有映射逐值不变
   （quest_completed=+15 / npc_goods_sold=+3 / npc_goods_bought=+1 / 其余 0）。
3. 无攻击无放弃 → 零变化；基线不变。

### WX-GEN-REQ-016 — 出图硬约束提示词外部化

新建 `generators/map/prompts/prompts.json`：`{ "version": 1, "changelog": [...],
"blocks": { <key>: <string> } }`，收纳以下提示词块（抽取自现硬编码，**逐字符不动**）：
1. `grid-global-seamless-skin.mjs` 的全部【最高优先级、不可违反】硬约束块与 PILOT 样板段；
2. `grid-style.mjs` 的 `pixelStylePhrase` 模板（保留 `${paletteHint}` 占位，以 `{{paletteHint}}`
   形式存储、读取后替换）;
3. `map-review.mjs` 的两段审查 instruction（基础质检 + 尺度质检）。
各模块启动时同步读 JSON；读取/解析失败 → 回退模块内保留的内置常量（不抛、不降级出图能力）。

**WX-GEN-AC-016（量化）**：
1. 新测试对每个外部化的提示词块做字符串相等断言：运行期拼出的完整提示词与抽取前的
   固定期望字符串逐字符一致（期望值以抽取前源码为准写死在测试中）。
2. 删除/损坏 prompts.json 后模块仍可加载且拼出相同提示词（回退路径测试）。
3. `prompts.json` 含 `version` 与非空 `changelog`；既有 grid 全部测试零回归。

## 划界（本 Phase 不做，防止范围蔓延）

- deliver/talk 任务的 AI 主动寻路趋近（涉及移动系统接线，留后续 Phase）。
- 声望衰减、任务链/时限/奖励物品、动态定价、NPC 间贸易。
- 提示词 A/B 测试框架；除上述三处外其他提示词的外部化。
- 对话中途写记忆；决策提示词人设注入。

## 验收出口（Phase 15 DoD）

1. 上述 7 条 Requirement 全部 verified（测试通过 + 追踪矩阵更新）。
2. `npm run verify` 离线（无 key 无外网）全绿，退出码 0。
3. `test/baseline.test.ts` 通过（基线逐字段不变，未重写基线）。
4. evidence/phase-15/ 含 verify 日志 + manifest + git 状态 + notes.md。
5. `harness/status.json` / `harness/requirement-traceability.json` / `PHASES.md` 更新。
