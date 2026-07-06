# 007 — Phase 7：任务 / 目标（涌现式、记忆驱动）

把已有的**记忆 + 经济 + 数值**串成"有目标可玩"的循环：NPC 由其**记忆**涌现出小委托（找回失物 / 送物 / 捎话 / 采买），
玩家（被控角色）可**接取**、达成**完成条件**后**交付获奖**（🪙 / 物品）；任务状态**落库、重启恢复**。决策见 ADR-0007。

**总红线（沿用全程）：**
- **LLM 永不直接改权威状态**（`WX-SEC-REQ-001`）：任务的接取 / 完成 / 发奖全部经**纯规则校验（`resolve*`）+ 单事务持久化 + 领域事件**；记忆驱动的任务生成是**确定性纯函数**（离线可复现），LLM 仅作可选润色、不碰真值。
- **离线可验证**：`npm run verify`（无 key 无外网）全绿；任务生成 / 校验 / 发奖全部确定性、有单测。
- **不破坏 Phase 0–6**：复用既有 `memories` / `character_wallets` / `inventory_items` / `events` 表与 `appendEvent`；新增 `quests` / `quest_progress` 附加表；单图 / 多图世界均适用。
- **重启恢复**：任务及其进度 `INSERT OR IGNORE` 播种 + 状态落库，重启后任务列表与状态一致。

---

### WX-QUEST-REQ-001 记忆驱动任务生成（确定性纯函数）
**状态：** approved
**描述：** 纯函数 `deriveQuestsFromMemories(npc, memories)` 扫描某 NPC 的记忆，按**确定性模板**把"未满足的愿望/未了之事"映射成**任务草案**（`QuestDraft`）：
触发信号 = 记忆 `importance ≥ 7` 且 `tags`/`content` 命中模板关键词。MVP 三类：
(a) **fetch（采买/找回）**——关键词"失窃/丢/找回/想要/采买" → 取得指定物品（`itemName`）；
(b) **deliver（送物）**——关键词"送给/捎给" → 把指定物品交给指定 NPC（`targetId`）；
(c) **talk（捎话/打听）**——关键词"捎话/打听/问问" → 与指定 NPC 对话。
每个草案含 `id`（由 `giverId|memoryId|type` 哈希派生，稳定）、`type`、`itemName?`、`targetId?`、`rewardGold`、`rewardItems?`、`title`、`description`、`memorySourceId`。
无挂钟 / 随机；同输入逐字段一致。LLM 不参与（仅后续可选润色 title/description）。
**验收：**
- WX-QUEST-AC-001：①给定含 quest-signal 记忆的 NPC，`deriveQuestsFromMemories` 产出 ≥1 个对应类型的 `QuestDraft`，字段（type/itemName/targetId/rewardGold）符合模板；②同输入两次产出**逐字段一致**且 `id` 稳定；③不含 quest-signal 的记忆 → 产出空；④奖励 `rewardGold > 0` 且有界（≤ 模板上限）。
**测试映射：** WX-QUEST-TEST-001
**证据要求：** 任务生成单测（模板/确定性/空集/奖励有界）。

### WX-QUEST-REQ-002 数据模型 + 持久化（quests / quest_progress + 重启恢复）
**状态：** approved
**描述：** 新增两表（`db.ts` SCHEMA_SQL 附加，既有表零改动）：
`quests`（`id, giver_id, type, item_name, target_id, title, description, reward_gold, reward_items(JSON), memory_source_id, created_day, created_tick`）+
`quest_progress`（`quest_id, receiver_id, status('offered'|'accepted'|'completed'|'failed'), accepted_day/tick, completed_day/tick`，主键 `(quest_id, receiver_id)`）。
世界加载时 `seedQuests`：对每个 NPC 跑 `deriveQuestsFromMemories` → `INSERT OR IGNORE` 写 `quests`（确定性、可重启恢复）。
**offered = 隐式**：任务存在于 `quests` 表、且某 receiver 尚无 `quest_progress` 行即为对其 offered；`quest_progress` 行仅在**接取**时创建（accepted），完成时转 completed。store 层 `quest-store.ts` 提供 CRUD。
**验收：**
- WX-QUEST-AC-002：①`seedQuests` 后 `quests` 非空、每条有合法 `giver_id` 与 `reward_gold>0`；接取前某 receiver 的 `getProgress` 为 `null`（隐式 offered）；②同世界二次 `seedQuests`（模拟重启）**不重复插入** `quests`、已有 `accepted/completed` 的 `quest_progress` 保持不变；③`quest-store` 增删查改（含 `markAccepted`/`markCompleted`）与 schema 一致（`:memory:` DB 单测）。
**测试映射：** WX-QUEST-TEST-002
**证据要求：** quest-store + seedQuests 单测（播种/幂等/重启保持）。

### WX-QUEST-REQ-003 接取任务（纯规则，actor 无关；端点被控守门）
**状态：** approved
**描述：** 纯函数 `resolveAcceptQuest({ quest, progress, actorId, sameMap })` **与 actor 是否被控无关**地校验：`actorId !== quest.giverId`（不能接自己的委托）、任务存在且 `status==='offered'`、giver 与 actor 同图。
**外部命令**经 `POST /api/quest/accept { questId, characterId }`：端点层额外要求 `getControlledBy(characterId)`（外部命令仅被控者，守 `WX-SEC-REQ-001`）→ 校验后**单事务**更新 `quest_progress(receiverId=actor).status='accepted'` + `appendEvent({ type:'quest_accepted', actorId, targetId:giverId, data:{questId} })`。
**服务端内部**（模拟层 AI，见 REQ-007）走同一 `resolveAcceptQuest` + 同一持久化，无需 controlledBy（服务端可信）。
**验收：**
- WX-QUEST-AC-003：①receiver 接取 offered 任务（经端点，被控）→ `status='accepted'`、产生 `quest_accepted` 事件；②端点：非被控 / 已非 offered / 跨图 / 接自己的委托 → 被拒（`ok=false` 带 code），状态不变、无事件。
**测试映射：** WX-QUEST-TEST-003
**证据要求：** resolveAcceptQuest 规则单测 + 接取端点前后状态对照。

### WX-QUEST-REQ-004 完成任务 + 奖励（校验完成条件 + 单事务发奖 + 事件 + 给予者记忆）
**状态：** approved
**描述：** 纯函数 `resolveCompleteQuest({ quest, progress, receiverInventory, nearTargetId, dialoguedTargetIds, sameMap })`（actor 无关）校验 `status==='accepted'` 且**完成条件**满足：
fetch → 背包含 `itemName`；deliver → 背包含 `itemName` 且贴近 `targetId`；talk → 已与 `targetId` 对话（事件存在）。
**外部命令** `POST /api/quest/complete { questId, characterId }`：端点层要求 `getControlledBy`（仅被控者）→ 校验后**单事务**：fetch/deliver 扣减背包对应物品（deliver 视为交付）→ `setGold(receiver, +rewardGold)` + `addInventoryItem(rewardItems)` → `quest_progress.status='completed'` →
`appendEvent({ type:'quest_completed', actorId:receiver, targetId:giverId, data:{questId, rewardGold} })` → 给 **giver 追加一条记忆**（`addMemory`，"<receiver>帮我…"，importance 中高）。**服务端内部**（AI，REQ-007）走同一规则 + 持久化。
**验收：**
- WX-QUEST-AC-004：①条件满足时完成 → 钱包 `+rewardGold`（精确）、奖励物品入背包、`status='completed'`、产生 `quest_completed` 事件、giver 新增 1 条记忆；fetch/deliver 的 `itemName` 从背包**扣减**；②重启后 `completed` 状态保持、不可二次发奖；③`resolveCompleteQuest` 在条件未满足时 `ok=false` 带 code。
**测试映射：** WX-QUEST-TEST-004
**证据要求：** resolveCompleteQuest 规则单测 + 完成端点前后（钱包/背包/状态/事件/记忆）对照 + 重启不二次发奖。

### WX-QUEST-REQ-005 非法 / 越界被拒（守 WX-SEC-REQ-001）
**状态：** approved
**描述：** 集中校验所有非法路径均被拒、权威状态不变、无事件：未接取就完成、完成条件未满足、非被控角色操作、跨图 giver/target、重复完成、对不存在/他人的任务操作。
**验收：**
- WX-QUEST-AC-005：①上述每种非法操作经 `resolve*` 返回 `ok=false`（对应 code），端点返回 4xx 且 `quests/quest_progress/wallets/inventory/events` **逐项不变**；②被控约束：仅 `getControlledBy(receiver)` 为真者可接取/完成。
**测试映射：** WX-QUEST-TEST-005
**证据要求：** 非法路径矩阵单测（每种拒绝 + 状态不变）。

### WX-QUEST-REQ-006 客户端任务面板（列表 / 接取 / 交付）
**状态：** approved
**描述：** `GET /api/quests?characterId=` 返回该被控角色可见任务（同图 giver 的 offered + 自己 accepted/completed）。客户端 `QuestPanel`：列出任务（标题/给予者/类型/奖励/状态）、**接取**按钮（offered→accepted）、**交付**按钮（accepted 且条件满足→completed，显示奖励）。复用既有面板/接管交互。
**验收：**
- WX-QUEST-AC-006：Playwright（env 门控）下：接管一个角色 → 打开任务面板见 ≥1 个 offered 任务 → 接取（状态变 accepted）→ 满足条件后交付 → 见 completed + 🪙 增加。切图/单图回归不变。
**测试映射：** WX-QUEST-TEST-006
**证据要求：** 任务面板 Playwright 截图（接取前后 + 完成获奖）+ 离线 `verify` 全绿日志。

### WX-QUEST-REQ-007 AI 自主接取/完成任务（模拟驱动、确定性、守 WX-SEC-REQ-001）
**状态：** approved
**描述：** AI（非被控）角色也能接取并完成任务——经**模拟层**（服务端内部可信）走**同一** `resolveAcceptQuest` / `resolveCompleteQuest` + 同一持久化 + 同一事件，**不经外部端点、不需 controlledBy**，且 **LLM 不参与裁定**（确定性纯函数选择）。
纯函数 `resolveAiQuestPick({ aiId, offeredQuests, sameMapBy })`：给定一个 AI 与其同图的 offered 任务集，**确定性**地选一个可接（排除自己为 giver 的、排除已满额），无则返回 null（选择稳定、可复现）。
模拟挂钩 `stepAiQuests(tick)`：每 tick 让 AI（确定性、有界——每 tick 至多处理 N 个）尝试 (a) 接取一个 `resolveAiQuestPick` 选中的任务；(b) 对已 accepted 且**条件已满足**的任务调用完成路径发奖落库。完成条件复用 REQ-004（背包/邻近/对话）。
**MVP 边界**：AI 不主动寻路去"制造"完成条件（那属 Phase 9 需求驱动）；本期只在条件**已自然满足**时由 AI 完成 + 接取选择确定性。
**验收：**
- WX-QUEST-AC-007：①`resolveAiQuestPick` 对给定输入**确定性**选同一任务（两次一致）、排除自身委托、无可选返回 null；②`stepAiQuests` 让一个 AI 接取一个同图 offered 任务 → 其 `quest_progress(receiver=ai).status='accepted'` + `quest_accepted` 事件（actorId=ai）；③该 AI 在完成条件满足时经同一规则完成 → 钱包 `+rewardGold`、`status='completed'`、`quest_completed` 事件、giver 记忆；④有界：单 tick 处理量 ≤ 上限；⑤不破坏被控玩家路径与既有模拟。
**测试映射：** WX-QUEST-TEST-007
**证据要求：** resolveAiQuestPick 确定性单测 + stepAiQuests 接取/完成（AI 为 receiver）状态对照 + 有界性断言。

### WX-QUEST-REQ-010 任务生命周期：跨日重新扫描记忆 + 长期无人接取的 offer 过期

**状态：** approved
**描述：** 修复"任务只在世界加载时播种一次，活跑期间新产生的合格记忆永远不会被翻出来生成任务"的缺口，
同时给因此可能持续增长的 offered 任务池加一道过期下架，避免无限堆积：

1. **跨日重新扫描**（`simulation-engine.ts` 的 `didAdvanceDay` 分支，`stepVendorRestock` 之后）：
   每次跨游戏日边界，对全体 NPC 重新跑一遍既有的 `seedQuests`（`services/quest-seed.ts`，逻辑不变，
   仍是 `deriveQuestsFromMemories` + `INSERT OR IGNORE`），把该 NPC 当前全部记忆（含边玩边产生的、
   如导演系统写入的）重新过一遍模板匹配。`insertQuestIfAbsent` 按 `id`（`giverId|memoryId|type` 哈希）
   幂等去重，不会重复插入、不会覆盖已有任务的任何字段。无需门控（不依赖 `WX_AGENT_BRAIN`，跨日推进
   本就是核心确定性主循环的一部分）。
2. **过期下架**（`QuestRecord.availability: "open" | "expired"`，新列 `quests.availability`，缺省
   `"open"` 向后兼容）：`store/quest-store.ts` 的 `expireStaleOfferedQuests(currentDay, thresholdDays)`
   在同一跨日钩子里被调用（阈值 `QUEST_OFFER_EXPIRE_AFTER_DAYS = 3` 天，`core/quests.ts`），把
   "创建已超阈值天数、且当前没有任何一条 `quest_progress` 行处于 `accepted`/`completed`"的 `open`
   任务标记为 `expired`（按当前进度快照判定，不看历史）：一条任务若曾被接取又经 `markAbandoned`
   放弃回 `offered`，此刻已不再有 `accepted`/`completed` 的进度行，超龄后仍会被判定过期；只要**此刻**
   存在任一 `accepted` 或 `completed` 的进度行（哪怕是别的 receiver 的），该任务就不会被过期。
   `resolveAcceptQuest`
   对 `availability==='expired'` 的任务返回新错误码 `expired`；`listVisibleQuests`／AI 的可接候选池
   （`quest-ai.ts` 的 offered 过滤）均排除已过期任务，不再展示、不再可被接取。纯规则 + 幂等落库，
   无 LLM、无随机、无挂钟。
**验收：**
- WX-QUEST-AC-010a：某 NPC 世界加载时无合格记忆（无任务）；活跑期间对其新增一条
  `importance>=7` 且命中模板关键词的记忆；推进跨过一次游戏日边界后，该 NPC 名下出现对应新任务
  （字段与直接调用 `deriveQuestsFromMemories` 产出一致）。
- WX-QUEST-AC-010b：一条任务创建后经过 `>= QUEST_OFFER_EXPIRE_AFTER_DAYS` 个游戏日、且此刻没有
  任何一条 `accepted`/`completed` 的进度行（含从未被接取、或曾接取又 `markAbandoned` 放弃回
  `offered` 的情形）→ 下一次跨日边界后 `availability` 变为 `expired`；未到阈值天数，或此刻确实
  存在 `accepted`/`completed` 的进度行 → 保持 `open`。
- WX-QUEST-AC-010c：`expired` 任务不再被 `resolveAcceptQuest` 允许接取（`code: "expired"`）、不再
  出现在 `listVisibleQuests` 的 offered 列表、不再进入 AI 的可接候选池；`open` 任务不受影响。
- WX-QUEST-AC-010d：`expireStaleOfferedQuests` 幂等（对已 `expired` 的任务重复调用不重复计数/不
  重复改动）；旧库缺 `availability` 列时幂等补列，既有任务读出默认为 `open`（向后兼容、行为不变）。
**测试映射：** WX-QUEST-TEST-010（`test/quest-lifecycle.test.ts`）
**证据要求：** `expireStaleOfferedQuests` 规则单测（阈值/幂等/当前有 accepted-completed 进度行则不过期）+
`resolveAcceptQuest`/`listVisibleQuests` 过期拒绝与隐藏 + 引擎接线集成测试（跨日边界触发重扫描
与过期，用 `test/helpers/world-harness.ts` 的 `bootstrapOfflineWorld` 离线驱动）。

### WX-QUEST-REQ-011 任务前置链（prerequisiteQuestId）——支撑主线任务

**状态：** approved
**描述：** 用户决策——加主线任务（多阶段、有先后顺序）与人物支线，需要任务之间能"串"起来：
一个任务可以声明依赖另一个任务，依赖未完成前，对所有 receiver 都**不可见、不可接**（而不是可见但接取被拒——
体验上应该像"下一章还没解锁"，不是"点了报错"）。

- `QuestDraft`/`QuestRecord` 新增 `prerequisiteQuestId?: string | null`（缺省 `undefined`/`null` =
  无前置，向后兼容——所有 Phase 7 既有任务不受影响）。
- `quests` 表新增列 `prerequisite_quest_id TEXT DEFAULT NULL`（惰性 `ALTER TABLE` 迁移，镜像
  `WX-QUEST-REQ-010` 的 `ensureAvailabilityColumn` 写法：`ensurePrerequisiteColumn()` +
  `__resetPrerequisiteColumnCacheForTests()`）。
- `resolveAcceptQuest`（`core/quests.ts`）新增校验：`prerequisiteQuestId` 非空时，若该前置任务对
  **同一 actor** 的进度 `status !== 'completed'` → `{ ok:false, code:'prerequisite_unmet',
  message:'前置委托尚未完成' }`（`QuestRuleError` 新增该错误码）。校验放在 `expired` 检查之后、
  `not_offered` 检查之前。`AcceptParams` 相应新增字段（`quest` 的 Pick 类型加
  `prerequisiteQuestId`；新增 `prerequisiteStatus: QuestStatus | null` 由调用方查好传入）。
- `services/quest-service.ts` 的 `acceptQuest`：查询 `quest.prerequisiteQuestId
  ? questStore.getProgress(quest.prerequisiteQuestId, actorId)?.status ?? null : null` 传给
  `resolveAcceptQuest`。
- `services/quest-service.ts` 的 `listVisibleQuests`：`status==='offered'` 且
  `prerequisiteQuestId` 非空且该前置对当前 viewer 未 `completed` → 跳过（隐藏，不展示为 offered）。
- `services/quest-ai.ts` 的 AI 可接候选池同理排除前置未满足的（避免 AI 试图越级接取，也避免
  `resolveAiQuestPick` 的候选池里混入注定会被拒绝的任务，浪费一次确定性选取）。
- 纯规则 + 幂等落库，无 LLM、无随机、无挂钟；不影响任何既有（无前置字段）任务的行为。
**验收：**
- WX-QUEST-AC-011a：`prerequisiteQuestId` 指向的任务对 actor 尚未 `completed` → `resolveAcceptQuest`
  返回 `{ok:false, code:'prerequisite_unmet'}`；已 `completed` → 正常放行（走原有 `not_offered`/
  `low_reputation` 等后续校验）；`prerequisiteQuestId` 为空 → 行为与 Phase 7 原版逐字节一致。
- WX-QUEST-AC-011b：前置未满足时，`listVisibleQuests`/AI 候选池均不包含该任务（隐藏，非"可见可点
  但报错"）；前置满足后下一次查询即可见/可接。
- WX-QUEST-AC-011c：旧库缺 `prerequisite_quest_id` 列时幂等补列（默认 `NULL`），既有任务读出
  `prerequisiteQuestId` 为 `null`、行为不变。
**测试映射：** WX-QUEST-TEST-011（`test/quest-chain.test.ts`）
**证据要求：** `resolveAcceptQuest` 前置校验单测（未满足拒绝/已满足放行/无前置不变）+
`listVisibleQuests`/AI 候选池隐藏断言 + 旧库兼容迁移单测。

### WX-QUEST-REQ-012 个人目标专属支线任务（从角色配置的 `personalGoal` 派生）

**状态：** approved
**描述：** 用户决策——每个 NPC 应有一条自己的支线任务（"这个人自己有点事"），而不是全靠碰运气
命中记忆关键词。`WX-STORY-REQ-004`（spec/029）在造世界时给每个角色生成一条结构化的
`personalGoal: { text, type: 'fetch'|'deliver'|'talk', itemName?, targetId? }`（写进
`CharacterProfile`，缺省 `null`/`undefined` 向后兼容）。本 REQ 世界加载时对每个有 `personalGoal`
的 NPC 确定性地派生**恰一条**专属任务（不依赖记忆关键词匹配——`personalGoal` 已经是结构化数据，
类型/物品/目标角色都是生成时定好的，不需要再猜）：
- 新函数 `derivePersonalGoalQuest(npc: {id, name, personalGoal})`（`core/quests.ts`）：纯函数，
  `personalGoal` 为空 → 返回 `null`；否则返回一条 `QuestDraft`：`id` = `` `personalquest_${npc.id}` ``
  （每 NPC 稳定唯一，与 `deriveQuestsFromMemories` 的 `quest_<hash>` id 空间及
  `WX-STORY-REQ-002` 的 `mainquest_*` id 空间均不冲突）、`giverId: npc.id`、字段直接取自
  `personalGoal`（`type`/`itemName`/`targetId`）、`title`/`description` 由 `personalGoal.text`
  套用与 `titleFor()` 同风格的模板生成、`rewardGold` 复用 `rewardFor()` 公式（固定重要度输入，
  如 8，因为个人目标本就是"重要事"，不依赖记忆的 `importance` 字段）、`prerequisiteQuestId: null`
  （个人支线不依赖主线，从世界开局即可尝试，与主线任务是两条独立的线）。
- `services/quest-seed.ts` 新增 `seedPersonalGoalQuests(npcs, gameTime): number`：对每个 NPC 调用
  `derivePersonalGoalQuest`，非空则 `insertQuestIfAbsent`（幂等，同既有模式）。
- `services/app-context.ts` 世界加载时（`seedQuests`/`seedMainQuestChain` 旁）追加调用。
- 无 `personalGoal` 的角色（旧世界/未生成该字段）→ `derivePersonalGoalQuest` 返回 `null`，
  `seedPersonalGoalQuests` 对其零动作，逐字节不变（向后兼容）。
**验收：**
- WX-QUEST-AC-012a：有 `personalGoal` 的 NPC，世界加载后 `quests` 表出现恰一条
  `id==='personalquest_'+npc.id` 的记录，字段与 `personalGoal` 一致、`prerequisiteQuestId===null`。
- WX-QUEST-AC-012b：无 `personalGoal` 的 NPC 不产生任何个人支线任务；重启（二次加载同一世界）
  不重复插入、已有 `quest_progress` 不受影响。
- WX-QUEST-AC-012c：该任务走与其他任务完全相同的接取/完成规则（`resolveAcceptQuest`/
  `resolveCompleteQuest`），不因"来自 personalGoal"而有特殊豁免。
**测试映射：** WX-QUEST-TEST-012（`test/quest-personal-goal.test.ts`）
**证据要求：** `derivePersonalGoalQuest` 纯函数单测（有/无 `personalGoal`、id 稳定）+
`seedPersonalGoalQuests` 幂等/重启单测 + 端到端接取完成走既有规则回归。

---

## 变更记录
- 2026-06-27：新增 Phase 7（`WX-QUEST-REQ-001~006`）。记忆驱动确定性任务生成（纯函数）+ quests/quest_progress 持久化 +
  接取/完成纯规则校验 + 单事务发奖 + 领域事件 + 给予者记忆 + 客户端任务面板。对应 `tasks/phase-7.yaml`、ADR-0007。
- 2026-06-27（修订）：用户决策——**AI 也可接任务**（新增 `WX-QUEST-REQ-007`：模拟驱动、确定性、守 SEC-REQ-001；`resolve*` 改 actor 无关、端点保留被控守门、模拟层 AI 走同一规则）；
  **战斗推迟为最后一个 Phase**（新增 Phase 10 战斗，见 `PHASES.md`，本期不开发）。对应 `tasks/phase-7.yaml` 追加 TASK-P7-007。
- 2026-07-04：用户反馈"实际游戏里看不到任务生成"——排查根因：`seedQuests` 此前只在世界加载时调用
  一次，活跑期间新产生的合格记忆永远不会被重新扫描；用户决策——按定期重新扫描修，并要求任务需要
  过期机制（新增 `WX-QUEST-REQ-010`：跨游戏日边界重新扫描记忆生成任务 + 长期无人接取的 offer 过期
  下架，`quests.availability` 新列）。
- 2026-07-04（同日追加）：用户反馈"NPC 缺乏故事性，只是乱转、对话每天一样"——用户决策：加主线任务 +
  人物支线 + 势力划分，且这些应由造世界时（一句话生成世界）就确定。新增 `WX-QUEST-REQ-011`
  （任务前置链 `prerequisiteQuestId`，支撑多阶段主线任务），世界生成层的势力/世界简介/主线大纲
  另见 `spec/029-story-worldgen.md`（`WX-STORY-REQ-001/002`）。
