# spec/031 — NPC 社交深度：性格特质(Trait) + 情绪值(Mood)/柔性精神崩溃 + AI 导演层(Storyteller)

- 状态：approved（Trait + 冷却修正已实现；本轮追加实现 WX-MOOD-REQ-001；
  WX-MOOD-REQ-002/Director 已锁定设计，排期在后——Director 与已有的 `spec/023`
  `WX-DIR-REQ-001/002`/`server/src/simulation/director.ts` 有重大重叠，实现前需先重新核对
  设计，不是从零新建）
- 关联：`spec/020`（关系系统 `WX-REL-REQ-001/002`，本 spec 的冷却修正直接扩展它）、
  `spec/021`（八卦传播 `gossip.ts`）、`spec/029`（`faction-library.mjs`/`personal-goal-library.mjs`
  的"确定性库+关键词匹配+哈希兜底"既有模式，本 spec 的 trait 库照抄同一模式）、
  `generators/economy/src/occupations.mjs`（`occupationFor(text)` 关键词匹配的原始来源）、
  `server/src/agent-brain/decision/fallback.ts`（冷却/对话候选逻辑）、
  `server/src/simulation/dialogue-generator.ts`（离线占位台词生成）、
  `server/src/core/quests.ts`/`quest-service.ts`（导演层最终落地为任务种子的目标管线）。
- 背景（不要重新排查）：本次会话对着真实录像（`output/worlds/structure-play` 的
  `timelines/.../events.jsonl`）+ 当前代码逐条核对过"NPC 互动是否稀薄"，结论：
  - 关系值累积效应、对话结果驱动关系变化、对话接受率受关系值调制、八卦写入对话生成——
    这四项**已经存在且已接线**（`core/relationship.ts` 的 `dialogueAcceptModifier`/
    `resolveRelationshipDelta`、`simulation/relationship-listener.ts:172-174`、
    `simulation/dialogue-generator.ts` 对 `agent-brain/memory/gossip.ts` 的引用），不是本
    spec 的范围。
  - 仍然成立、本 spec 要修的：①`decision/fallback.ts` 的 `findConversationCandidate`
    对所有 peer 一律用固定 60000ms（`PLAYER_CONVERSATION_COOLDOWN`，命名历史遗留，实际对
    NPC-NPC 配对同样生效）冷却，人少的世界容易出现"聊过一轮就集体空转"；②
    `dialogue-generator.ts` 的离线/确定性占位台词是纯写死模板（代码注释自述"本就模板化"），
    和真实 LLM 贴题台词之间是非黑即白的二元状态，没有中间档；③直接对话候选目前严格限定
    "同一 `mapId`"（`agent-brain/step.ts:293`），八卦虽不绑定地图，但要跨图传播事实上依赖
    "恰好有 NPC 跑去另一张图还恰好聊到"，没有主动机制，实际未验证跑通过。
  - 另外调研了 RimWorld 的 AI Storyteller（导演按张力节奏投放事件，而非固定剧本/纯随机）、
    Trait（一小撮性格标签，用小的数值修正批量制造行为差异）、Thought→Mood→Mental Break
    （会衰减的"念头"叠加成情绪值，情绪值跌破阈值触发行为后果）三套机制，认为可以在**不新增
    战斗/基地经营玩法**的前提下适配（本项目没有这类系统，RimWorld 的"暴走砸东西"式后果需要
    换成社交向的柔性版本）。
- 红线沿用（本项目全程适用，重申）：
  - `WX-SEC-REQ-001` —— LLM 永不直接改权威状态。Trait 分配、Mood 阈值判定、Director 的
    事件类别选择，**全部是确定性代码**；LLM 只负责在阈值/类别已经确定之后，把结果写成台词/
    文案（例如"精神崩溃时说什么""导演种子事件的具体描述"），不参与"是否触发""触发哪一类"
    这些决策。
  - 所有新增的权威状态变化必须经命令 + 领域规则 + 事件（沿用 `relationship_change`/
    `memory_created` 等既有事件模式，新增 `mood_changed`/`mental_break_triggered`/
    `director_incident_seeded` 事件类型）。
  - 离线可验证：`npm run verify`（无 key 无外网）全绿；所有新纯函数（trait 库匹配、mood 聚合、
    阈值判定、director 的 MTB 定时器）必须是确定性单测（同输入同输出，禁挂钟/未播种随机）。
  - 向后兼容：既有角色档案（无 `traits`/`mood` 字段）、既有世界（`output/worlds/*`、
    `library/worlds/*`、`test/fixtures/baseline-world`）必须继续原样加载——新字段/新表缺失时
    全部优雅降级（无 trait → 空数组；无 mood 记录 → 视为中性 mood）。
  - 不破坏 Phase 0–16 与活小镇/任务系统任何既有测试/证据。

## 1. Trait 数据模型 + 确定性库 + 人设期分配（WX-TRAIT-REQ-001）

### WX-TRAIT-REQ-001 每个 NPC 分配 1-3 个结构化性格特质
**状态：** approved（本轮实现）
**描述：**
- 新文件 `server/src/core/trait-library.ts`（镜像 `orchestrator/src/faction-library.mjs`
  的"确定性库 + 关键词匹配 + 哈希兜底"模式，但用 TypeScript，因为落在 server 侧、被运行时
  代码消费，不是造世界期的一次性 mjs 脚本）：
  - `TRAIT_LIBRARY: Trait[]`——固定 10~14 个 trait（如 乐观/暴躁/敏感/坚韧/多疑/热情/寡言/
    记仇/健忘/胆小……，zh/en 双语文案），每个 trait 是纯数据：
    `{ id, name, description, moodThresholdModifier, dialogueToneHint }`。
    `moodThresholdModifier` 供 §3 的 Mood 阈值使用（本 requirement 只定义数据结构，不消费）；
    `dialogueToneHint` 供 §2 的对话语气/离线模板分支使用。
  - `traitsFor(personality: string, motivation: string, seed: string): TraitId[]`——纯函数：
    先按关键词匹配（如"暴躁""易怒"关键词命中"暴躁" trait，镜像
    `occupations.mjs#occupationFor` 的关键词匹配写法），命中数 > 上限（3）时用
    `fnv1aHex(seed)` 确定性地从命中集合里选 3 个；命中数为 0 时，用同一哈希从整个
    `TRAIT_LIBRARY` 里确定性选 1-2 个兜底（保证任何角色都非空）。同输入必产同输出。
- `server/src/types/character.ts` 的 `CharacterProfile` 新增可选字段
  `traits?: string[]`（trait id 数组，缺省 `undefined` 时向后兼容视为 `[]`）。
- `server/src/utils/config-loader.ts` 的 `normalizeCharacterProfile()` 增加读取
  `traits`（数组且元素均为非空字符串则保留，否则回退 `[]`；镜像既有 `faction`/
  `personalGoal` 字段的读取写法）。
- 造世界期分配的落地点（**只加一处调用，不改其余生成逻辑**）：`orchestrator/src/
  config-generator.mjs` 写每个角色 JSON 时，若角色对象没有 `traits` 字段，调用
  `traitsFor(character.personality, character.motivation, \`${worldNameSeed}|${character.id}\`)`
  写入；链路 C（`generators/worldgen/narrative.mjs#applyNarrativeLayer`）同样追加这一步
  （镜像它已经在做的"给每个角色追加 faction/personalGoal 字段"模式，一并加 traits）。
**验收：**
- WX-TRAIT-AC-001a：`traitsFor` 纯函数级——同一 `(personality, motivation, seed)` 两次调用
  结果逐字段一致；不同 `seed` 大概率（非强制）产出不同结果（避免"哈希函数写反导致恒定输出"
  这类隐蔽 bug，用至少 5 组不同 seed 断言不是全部相同）。
- WX-TRAIT-AC-001b：关键词命中路径——构造一个 personality 文本明确含某 trait 的关键词，断言
  `traitsFor` 返回结果包含该 trait id。
- WX-TRAIT-AC-001c：兜底路径——personality/motivation 均为不含任何已知关键词的字符串，
  断言仍返回非空数组（长度 1-2），且值在 `TRAIT_LIBRARY` 的 id 集合内。
- WX-TRAIT-AC-001d：向后兼容——现有无 `traits` 字段的角色档案（fixture）经
  `normalizeCharacterProfile` 读取后 `traits` 为 `[]`，不抛错。
**测试映射：** `test/trait-library.test.ts`（纯函数级，覆盖 AC-001a/b/c）+
`test/config-loader.test.ts` 追加 AC-001d 一条断言（若该测试文件已存在则追加，不新建重复文件）。
**证据要求：** `npx vitest run test/trait-library.test.ts` 全绿日志；`npm run verify` 回归全绿
（记录改动前后测试计数）。

## 2. Trait 消费点：对话语气 + 离线台词分支（WX-TRAIT-REQ-002）

### WX-TRAIT-REQ-002 用 trait 给离线兜底台词加一档"确定性但贴题"的中间档
**状态：** approved（本轮实现）
**描述：**
- 现状（不要重新排查）：`server/src/simulation/dialogue-generator.ts` 目前只有两档——
  真实 LLM 可用 → 贴题台词；LLM 不可用/离线 → 打上 `tags:["fallback"]` 的固定模板句
  （逐字重复、不看角色是谁）。
- 本 requirement **只改离线兜底这一条路径**，不改 LLM 可用时的行为：`dialogue-generator.ts`
  的离线占位台词生成函数，改为按"该角色的 `traits[0]`（若有）对应的
  `dialogueToneHint`"从**每个 trait 对应的一小组固定模板句**（每 trait 2-3 句，
  `trait-library.ts` 里一并定义 `traitFallbackLines: Record<TraitId, string[]>`）中，
  用确定性哈希（角色 id + tick/对话序号做种子）选一句，而不是全体角色共用同一句通用模板。
  没有 `traits` 的角色（向后兼容路径）继续走原有的通用模板，行为不变。
- 同时把 trait 的 `dialogueToneHint` 追加进真实 LLM 路径的 prompt 组装（在现有拼接
  角色人设的地方加一行"性格提示：{dialogueToneHint}"），让真实 LLM 台词也能体现 trait，
  不只是离线路径。
**验收：**
- WX-TRAIT-AC-002a：两个 `traits` 不同的角色，在离线/确定性模式下产出的台词模板**不再逐字
  相同**（至少覆盖 3 组不同 trait 各断言一次，选中的句子确实来自该 trait 的
  `traitFallbackLines`）。
- WX-TRAIT-AC-002b：无 `traits` 字段的角色，离线台词行为与改动前逐字节一致（回归断言，防止
  误伤既有 fixture 快照）。
- WX-TRAIT-AC-002c：确定性——同一角色+同一 seed 两次生成，选中的离线台词逐字一致。
**测试映射：** `test/dialogue-generator.test.ts`（若已存在则追加用例，覆盖 AC-002a/b/c）。
**证据要求：** 同 §1，附带一次真实（或离线）生成两个不同 trait 角色对话的日志摘录对比。

## 3. 冷却时长按关系状态调整（WX-REL-REQ-007，扩展 spec/020）

（注：`WX-REL-REQ-003` 在 `spec/020` 里已被"事件驱动累积"占用，本节最初误用了这个编号，
已订正为下一个可用的 `WX-REL-REQ-007`——spec/020 现有 `WX-REL-REQ-001~006`。）

### WX-REL-REQ-007 对话冷却按双方关系状态浮动，而非对所有配对一刀切
**状态：** approved（本轮实现）
**描述：**
- 现状：`server/src/agent-brain/decision/fallback.ts#findConversationCandidate` 对所有
  peer 用同一个 `PLAYER_CONVERSATION_COOLDOWN`（60000ms）过滤候选人，不看双方关系。
- 新增纯函数（放 `server/src/core/relationship.ts`，与既有 `dialogueAcceptModifier`/
  `priceModifier` 并列）：`cooldownModifier(label: RelationshipLabel): number`——
  返回一个乘数：朋友/恋人 0.5（冷却减半，更容易重新搭话）、仇人 1.5（冷却拉长，双方更少
  主动碰面）、其余（陌生人/熟人）1.0（不变）。纯数据映射，不依赖 mood（mood 系统本 spec
  §4 才落地，本 requirement 不等 mood 就位）。
- `findConversationCandidate` 的调用方（`agent-brain/step.ts` 组装 `DecisionInput` 处）在
  取 `lastConversedAt` 时，改用 `PLAYER_CONVERSATION_COOLDOWN * cooldownModifier(label)`
  作为该配对的实际冷却时长（需要把关系 label 传进 `PerceivedPeer`，`step.ts` 已经在算
  `acceptModifier` 时查过一次 `getRelationship(a,b)`，这里复用同一次查询结果，不重复查库）。
**验收：**
- WX-REL-AC-007a：`cooldownModifier` 纯函数级——朋友/恋人返回 0.5，仇人返回 1.5，
  陌生人/熟人/出生固定标签返回 1.0。
- WX-REL-AC-007b：集成——构造两个"朋友"关系的 NPC，断言其重新进入对话候选池所需的等待
  时间短于两个"陌生人"NPC（在同一个确定性 tick 序列下对比）。
- WX-REL-AC-007c：向后兼容——关系查询失败/关系为默认"陌生人"时，冷却时长与改动前完全一致
  （回归断言）。
**测试映射：** `test/relationship-core.test.ts` 追加 AC-007a；`test/brain-decision.test.ts`
追加 AC-007b/c。
**证据要求：** 同 §1。

## 4. Mood 数据模型 + 柔性精神崩溃（WX-MOOD-REQ-001/002）

### WX-MOOD-REQ-001 情绪值由既有记忆的情绪字段聚合而成（不新建 Thought 表）
**状态：** approved（本轮实现）
**描述：**
- **关键复用**：不新建"Thought"领域概念/新表。`server/src/types/character.ts` 的
  `MemoryEntry` 已经有 `emotionalValence: number`（正负号=情绪正负）、
  `emotionalIntensity: number`（幅度，现有写入点用 0-10 量级，见
  `memory-manager.ts` 默认 `emotionalIntensity: 1`）两个字段，且每条记忆自带
  `gameTick`——这三者天生就是 RimWorld"会衰减的念头"要的东西，不需要另起炉灶。
  注意：`decayFactor` 字段**不要用**在这里——它现有语义是"反思压缩后的可信度权重"
  （`simulation-engine.ts:1238` 反思时打 0.3 折），不是"随时间流逝的情绪衰减"，两者
  语义不同，混用会产生难以察觉的耦合 bug。
- 新纯函数 `server/src/core/mood.ts`（镜像 `core/relationship.ts` 的风格：零 IO、零 LLM、
  零挂钟/随机）：
  - `MOOD_BASELINE = 50`、`MOOD_MIN = 0`、`MOOD_MAX = 100`、`MOOD_MEMORY_WINDOW_DAYS = 2`
    （按天表达，不按固定 tick 数——本项目每天 tick 数随 scene 配置可变，见
    `core/needs.ts` 头部注释"一天的 tick 数随世界 scene 配置而变，故按天表达、运行时
    除以 ticksPerDay 得每 tick 速率"这一既有惯例，`moodOf` 照抄同一模式）。
  - `moodOf(memories: MemoryEntry[], currentTick: number, windowTicks: number,
    thresholdModifierSum: number): number`——纯函数：`windowTicks` 由调用方用
    `MOOD_MEMORY_WINDOW_DAYS * ticksPerDay`（`ticksPerDay` 来自既有
    `getTicksPerScene`，镜像 `needs.ts#staminaDecayPerTick` 的传参方式）算出后传入，
    `moodOf` 自己不碰任何 scene 配置。过滤出 `currentTick - m.gameTick <= windowTicks` 且
    `m.emotionalValence !== 0` 的记忆，按"线性随年龄衰减"（`weight = 1 -
    (currentTick - m.gameTick) / windowTicks`，超窗口权重为 0）加权求和
    `m.emotionalValence * m.emotionalIntensity * weight`，叠加到 `MOOD_BASELINE`，
    钳制到 `[MOOD_MIN, MOOD_MAX]`。`thresholdModifierSum`（多个 trait 的
    `moodThresholdModifier` 之和）本函数只透传给调用方用于 §"WX-MOOD-REQ-002" 的阈值
    判定，不影响 mood 数值本身（阈值修正只该改"多低算崩溃"，不该改"情绪值多少"，
    两者混在一起会让单测无法独立断言）。
  - 调用方从 `getMemoriesByCharacter`（`store/memory-store.ts` 既有导出）取该角色记忆，
    实际传参时按 `currentTick` 过滤/查询范围可以由调用方自行做（不要求 `moodOf` 自己
    做数据库查询——纯函数不碰 IO）。
- 新事件类型 `mood_changed`（追加到 `types/simulation.ts` 的 `SimEventType` 联合类型，
  沿用既有 `eventStore.appendEvent` 写法），只在 mood 跨越"陌生人式"三段区间边界时
  （见下方阈值定义）发一次，不是每 tick 都发。
**验收：**
- WX-MOOD-AC-001a：`moodOf` 纯函数级——构造几条不同 `gameTick`/`emotionalValence`/
  `emotionalIntensity` 的记忆 + 固定 `windowTicks`，断言窗口内的按预期加权求和、窗口外的
  完全不计入。
- WX-MOOD-AC-001b：确定性——同一入参（含同一 `windowTicks`）两次调用结果一致。
- WX-MOOD-AC-001c：钳制——构造极端输入（大量强烈负面记忆）断言结果不低于
  `MOOD_MIN`，反之不超过 `MOOD_MAX`。
- WX-MOOD-AC-001d：无相关记忆（空数组/记忆均在窗口外）→ 返回 `MOOD_BASELINE`（中性）。
**测试映射：** `test/mood.test.ts`（纯函数级，覆盖 AC-001a/b/c/d）。
**证据要求：** 同 §1。

### WX-MOOD-REQ-002 情绪值跌破阈值触发柔性版"精神崩溃"（非暴力后果）
**状态：** approved（本轮实现——用户已明确"先做出能跑的版本，数字以后再调"，不再等
"完美校准数据"阻塞；下方三个阈值常数是**起点默认值**，不是最终锁定值）。
**描述：**
- 阈值（镜像 RimWorld 的 35/20/5 三级比例关系，`major=4/7×minor`、`extreme=1/7×minor`，
  换算到本项目 `[MOOD_MIN,MOOD_MAX]=[0,100]`）：`MINOR_THRESHOLD=35`、
  `MAJOR_THRESHOLD=20`、`EXTREME_THRESHOLD=5`，新增到 `core/mood.ts`。
- `effectiveThresholds(thresholdModifierSum: number): {minor,major,extreme}`——纯函数：
  `minor = clamp(MINOR_THRESHOLD + thresholdModifierSum, 20, 50)`（trait 的
  `moodThresholdModifier` 之和整体平移 minor 基准，`major`/`extreme` 按同一固定比例
  `4/7`、`1/7` 联动算出，不各自独立平移），钳制防止极端 trait 组合把阈值顶到离谱位置。
  这是 §"WX-MOOD-REQ-001" 里 `moodOf` 的 `thresholdModifierSum` 参数第一个真正消费方。
- 三档行为后果（从便宜到贵，均需接进既有机制，不新建平行执行层）：
  - **轻度**（mood < minor）：语气变差。复用 §2 已验证的 trait 语气分支机制
    （`traitFallbackLines`/`pickTraitFallbackLine`，`dialogue-generator.ts` 的
    `applyTraitFallbackLine`）——加一个不挂在任何 trait 下、单独由 mood 触发的
    "情绪低落"离线台词池（同一个选句函数可以接受"追加候选池"而不是只认 trait 归属，
    具体实现时决定是扩展 `pickTraitFallbackLine` 签名还是新增一个并列函数，哪个改动
    更小选哪个）；真实 LLM 路径同理在 `formatPersonaCardBlockForPair`
    （`llm/prompt-builder.ts`）追加一行"情绪提示：最近心情低落"（mood < minor 时才加）。
  - **中度**（mood < major）：
    (a) 当天日程改写——新增 `applyMoodOverride(segments, moodSnapshot, resolver, seed)`
    （`agent-brain/planning/planner.ts`），**逐字镜像已有的 `applySurvival`**
    （同文件 115 行附近：低 gold/低体力时把非关键 segment 改写成"加班"/"回家歇着"，
    从不覆盖 `work`/`open_shop`/`goal` 这类已经有意义的 segment，纯函数、输入不可变、
    返回新数组）——mood < major 时把非关键的"社交/闲逛"segment 改写成"不想搭理人，
    自己一个人待着"，同样绝不覆盖 `work`/`open_shop`/`goal`。在 `buildPlan` 内
    `applySurvival` 调用处（约 201 行）紧接着调用，签名/线程方式镜像
    `survival?: SurvivalSnapshot | null` 这个既有参数一路从 `daily-plan.ts` 传下来的
    模式（新增一个类似的 `mood?: MoodSnapshot | null` 可选参数，不改 `survival` 本身）。
    (b) 暂停主动发起对话——在 `agent-brain/decision/fallback.ts#deterministicDecision`
    最前面（紧挨着已有的 `if (input.selfControlled) return idle(...)` 那个早退分支）
    加一条 `if (input.moodBelowMajorThreshold) return idle("mood too low to initiate")`
    ——只影响"该角色主动发起"，不影响"被其他角色邀请时是否接受"（被动接受仍走既有
    `acceptModifier`/`cooldownModifier` 逻辑，不受此项影响）。
  - **重度**（mood < extreme）：触发一次性事件 `mental_break_triggered`——**逐字镜像
    `simulation/director.ts` 已经验证过的事件注入写法**（该模块头部注释："calls the SAME
    underlying primitives the broadcast handler calls (eventStore.appendEvent +
    memoryManager.addMemory) directly"）：直接调用 `eventStore.appendEvent` +
    `memoryManager.addMemory`，不经 HTTP、不新建执行引擎；LLM 只负责生成这次"当众爆发"
    的具体台词/记忆文案，触发与否是确定性阈值判断，不由 LLM 决定。同时镜像
    `director.ts` 的 `DIRECTOR_COOLDOWN_DAYS` + 全局态 cooldown key 记录手法
    （避免同一角色同一天/短期内反复触发），不要求做播种随机计时器那么复杂——直接照抄
    "冷却期内不重复触发"这一条更简单、风险更低，足够满足"崩溃不是每 tick 都发生"
    这个要求。
**验收：**
- WX-MOOD-AC-002a：`effectiveThresholds` 纯函数级——`thresholdModifierSum=0` 时返回
  `{35,20,5}`；正/负偏移按比例联动且钳制在安全区间内。
- WX-MOOD-AC-002b：轻度语气——mood 低于 minor 阈值的角色，离线台词/LLM prompt 确实带上
  情绪低落提示；mood 正常的角色不受影响（回归断言）。
- WX-MOOD-AC-002c：`applyMoodOverride` 纯函数级——mood 低于 major 阈值时非关键 segment
  被改写，`work`/`open_shop`/`goal` 类型 segment 绝不被覆盖（镜像 `applySurvival` 已有的
  同款测试断言风格）。
- WX-MOOD-AC-002d：`deterministicDecision`——mood 低于 major 阈值的角色不会主动发起对话
  （`start_conversation` intent 不出现），但仍可被其他角色邀请（被动接受路径不受影响）。
- WX-MOOD-AC-002e：`mental_break_triggered` 事件——mood 低于 extreme 阈值时确实写入一条
  该类型事件 + 一条记忆；同一角色在冷却期内不重复触发（镜像 director.ts 冷却断言风格）。
- WX-MOOD-AC-002f：向后兼容——不传 mood/mood 处于正常区间的角色，以上所有行为与改动前
  完全一致（回归断言，尤其是 `applyMoodOverride` 缺省时 `buildPlan` 输出不变、
  `deterministicDecision` 不受影响）。
**测试映射：** `test/mood.test.ts` 追加 AC-002a；`test/dialogue-generator.test.ts` 追加
AC-002b；`test/agent-brain-planner.test.ts` 或等价文件追加 AC-002c；
`test/brain-decision.test.ts` 追加 AC-002d；`test/mental-break.test.ts`（新建）覆盖
AC-002e；各文件回归断言覆盖 AC-002f。
**证据要求：** 同 §1，另需一次真实/离线跑通 mood 跌破三档阈值后各自行为生效的日志摘录。

## 5. AI 导演层（WX-DIRECTOR-REQ-001/002）

**⚠️ 实现前必读**：本节最初起草时没有查到仓库里已经存在 `server/src/simulation/director.ts`
（`spec/023-living-town-director.md`，`WX-DIR-REQ-001/002`——张力信号用"drama 分数低迷 N 天"、
命中后从固定 `DIRECTOR_SEEDS` 库里挑一个种子注入、`DIRECTOR_COOLDOWN_DAYS` 冷却），与本节
"按关系/mood 张力注入事件种子"高度重叠。**排期到时不得从零新建一套并行系统**，第一步必须是
重读 `spec/023` + `director.ts`/`director-seeds.ts` 全文，评估是"扩展既有 `evaluateTension`
式触发条件去同时考虑关系恶化/mood 均值"，还是"新增种子类别接入既有 `DIRECTOR_SEEDS` 库"，
两条路径哪条改动更小、风险更低，再动手——不得重复本节曾经犯过的"没查现状就设计"的错误。

### WX-DIRECTOR-REQ-001 每日张力评估 + 事件类别选择 + 任务种子注入
**状态：** approved（设计已锁定，排期在 Mood 落地之后，因为张力信号要用到 mood 均值）
**描述（要点）：**
- 每日（复用既有 daily-plan 的"新的一天"触发点，不新增独立 tick 循环）跑一次纯函数
  `evaluateTension(worldState): DirectorSignal`——输入：距上次"重大事件"的天数、关系恶化/
  升温的配对数（`relationship-store` 已有数据）、全镇 mood 均值（依赖 §4）。
- 事件类别（镜像 RimWorld 的 category + MTB 思路，简化版）：`relationship_conflict`/
  `reconciliation_opportunity`/`newcomer_visitor`/`goods_event`/`misc`，每类别一个确定性
  播种的"均值 N 天"计时器 + 静默期越久权重越高（镜像 Cassandra 的"晴天太久必须下雨"、
  刚出事给一段缓冲期的"adaptation"思路）。
- 命中后：**不直接改状态**，生成一个"事件种子"对象，交给既有 `quest-service`/
  `quest-seed.ts` 管线落成一条真正的支线任务（复用 §"WX-QUEST-REQ" 系列既有落库路径，
  不新建一套执行引擎）；LLM 只负责把种子写成任务的 title/description 文案。
**测试映射（占位）：** `test/director.test.ts`。

### WX-DIRECTOR-REQ-002 跨图传播由导演层主动处理
**状态：** approved（设计已锁定，排期同上）
**描述（要点）：**
- 导演层的信号采集（关系值、mood）本身不区分 `mapId`，天然是全镇视角；当某个事件种子的
  "当事人"分布在不同地图时，导演直接在**另一张图**上生成一个引用性的种子（如"某角色提起
  听说……"），不依赖某个 NPC 真的物理走位过去才能传播——这条路径与 §"WX-DIRECTOR-REQ-001"
  共用同一套种子→任务管线，只是种子的落点地图由导演决定，不是 NPC 决定。
**测试映射（占位）：** 并入 `test/director.test.ts`。

## 变更记录
- 2026-07-05：新增 spec/031。背景是本次会话对着真实录像+当前代码核对"NPC 互动稀薄"的
  具体成因，确认关系值/八卦已经接线（不在本 spec 范围），锁定 Trait→Mood→Director 三层
  架构 + 两处既有机制的具体修正（冷却按关系浮动、离线台词按 trait 分支），参考 RimWorld
  的 Storyteller/Trait/Thought-Mood-MentalBreak 三套机制但去掉了战斗/基地经营相关、
  不适用于本项目的部分（详见对话记录）。`WX-TRAIT-REQ-001/002`、`WX-REL-REQ-007` 本轮实现；
  `WX-MOOD-REQ-001/002`、`WX-DIRECTOR-REQ-001/002` 设计已锁定，排期在后（有真实依赖顺序：
  Director 依赖 Mood 的均值信号，Mood 的阈值修正依赖 Trait，不能打乱顺序并行做）。
- 2026-07-05（同日追加）：两个 sonnet 子代理并行实现 `WX-TRAIT-REQ-001/002`（`server/src/
  core/trait-library.ts` + `orchestrator/src/trait-library.mjs` 镜像版 + `character.ts`/
  `config-loader.ts`/`config-generator.mjs`/`narrative.mjs`/`dialogue-generator.ts`/
  `prompt-builder.ts` 接线）与最初写作 `WX-REL-REQ-003` 的冷却修正（因为编号与 `spec/020`
  已有的"事件驱动累积"requirement 撞车，订正为 `WX-REL-REQ-007`——两处子代理产出的代码
  注释/测试用例名也一并订正）。`npm run verify`：151 files / 1210 tests 全绿（较此前
  149/1177 净增 2 文件 33 用例），traceability 新增 3 条（`WX-TRAIT-REQ-001/002`、
  `WX-REL-REQ-007`，均 `status: implemented`）。
- 2026-07-05（第三次追加）：一个 sonnet 子代理实现 `WX-MOOD-REQ-001`——`server/src/core/
  mood.ts`（纯函数 `moodOf` + IO 包装 `moodForCharacter`），复用既有 `MemoryEntry.
  emotionalValence`/`emotionalIntensity`/`gameTick`，不新建 Thought 表。实现中额外发现并
  正确处理了一个精细点：`MemoryEntry.gameTick` 是场景内相对 tick（每天归零，与 `gameDay`
  成对），必须先用既有 `absoluteTick()` 换算成绝对 tick 才能跨天做窗口比较——`moodOf` 本身
  保持与此无关（只认调用方给的统一口径 tick），换算职责放在 `moodForCharacter` 里，与
  `core/memory-manager.ts#computeScore` 的既有换算惯例一致。`WX-MOOD-REQ-002`（阈值触发的
  柔性精神崩溃）与 `WX-DIRECTOR-REQ-001/002`（导演层，发现与既有 `spec/023`/`director.ts`
  重大重叠，需先重新核对设计）本轮均未实现，仍排期在后。`npm run verify`：152 files /
  1219 tests 全绿（较此前 151/1210 净增 1 文件 9 用例），traceability 新增 1 条
  （`WX-MOOD-REQ-001`，`status: implemented`）。
- 2026-07-05（第四次追加）：一个 sonnet 子代理实现 `WX-MOOD-REQ-002` 三档行为后果——
  `core/mood.ts` 加 `effectiveThresholds`；轻度语气复用 Trait 语气分支（新增
  `applyMoodOrTraitFallbackLine`，mood 优先于 trait）；中度新增 `applyMoodOverride`
  （逐字镜像 `applySurvival` 的日程改写手法，接进 `buildPlan`）+ `deterministicDecision`
  早退分支（只挡"主动发起"，不挡"被动接受"）；重度新增 `simulation/mental-break.ts`
  （镜像 `director.ts` 的事件注入手法，冷却按角色单独记录、比 director 的多种子池简单）。
  `npm run verify`：153 files / 1246 tests 全绿，traceability 新增 1 条
  （`WX-MOOD-REQ-002`，`status: implemented`）。
  **⚠️ 已知缺口，需要下一步补上**：三档机制全部是"内部纯函数+接口线程正确、向后兼容默认关闭"
  （`mood`/`moodBelowMajorThreshold` 均为可选参数，缺省 `null`/`undefined` 时行为与改动前
  逐字节一致——这也是为什么全量回归测试能保持全绿），但**没有任何真实调用点去算出真实
  mood 值并传进去**：`agent-brain/step.ts` 组装每 tick 的 `DecisionInput` 时没有调用
  `moodForCharacter`/`effectiveThresholds` 算出 `moodBelowMajorThreshold`；
  `daily-plan.ts` 的真实调用方没有算出真实 `MoodSnapshot` 传给 `buildPlan`；
  `simulation-engine.ts`/`step.ts` 没有任何地方调用 `maybeTriggerMentalBreak`。
  也就是说，**当前工作树里 Mood 对游戏行为的实际影响是零**——所有函数都对、都测过、
  接口都通了，但没人在真实 tick 循环里调用它们喂真实数据。这是收尾这个 spec 前必须做的
  最后一步，不算"完成"。
- 2026-07-06（第五次追加，收口）：一个 sonnet 子代理补上上一条记录的缺口——三处真实调用点
  全部接线：`agent-brain/step.ts` 每 tick 为当前决策角色调用 `moodForCharacter`/
  `effectiveThresholds(0)` 算出真实 `moodBelowMajorThreshold`；`agent-brain/
  planning-step.ts` 新增 `moodOf()` 辅助（镜像既有 `survivalOf()`）算出真实
  `MoodSnapshot` 传给 `generateDailyPlan`；`simulation/simulation-engine.ts` 每天新一天
  开始时逐角色调用 `maybeTriggerMentalBreak`。三处均 `isBrainEnabled()` 门控（默认关，
  基线不受影响），thresholdModifierSum 本轮固定传 0（按 trait 求和是标注的未来增强项，
  不在本轮范围）。对话语气那条线（Task 4）核实后发现**已经是真接线**，不需要补。
  **重要发现（副产品，未修复，已用 spawn_task 另开单独任务跟踪）**：接线过程中发现
  `simulation-engine.ts` 里既有的导演系统触发条件 `gameTime.tick===0 && isBrainEnabled()`
  在当前引擎实现下**从未在真实 tick 循环里成立过**——`advanceTick()` 保证"新 tick===0"
  必然与"跨日"同时发生，而跨日分支在到达这个判断之前就已经 `return` 了。也就是说
  `spec/023`/`WX-DIR-REQ-001/002` 的导演系统自上线以来可能从未在真实模拟里触发过（只在
  `director-trigger.test.ts` 里直接单测 `maybeDirect()` 本身，绕开了这个不可达条件）。
  本次新加的精神崩溃检测**没有照抄这个不可达条件**，而是放进了真正"每天一次"会执行到的
  `didAdvanceDay` 分支（与同分支内的 `stepVendorRestock`/`seedQuests` 对齐）。**未修改
  `director.ts` 本身**——那是一个独立的、影响范围更大的既有 bug，留给专门的任务处理。
  `npm run verify`：153 files / 1253 tests 全绿（较此前 153/1246 净增 7 用例，含一处
  真实回归修复：`test/experiment-bad-reputation.test.ts` 的 1 天窗口在 mood 阻断真正生效后
  太紧张——攻击者/受害者互相报复导致双方 mood 崩到接近 0、暂时无法主动发起对话，
  原有的所有断言在窗口放宽到 2 天后依然全部成立，确认是正确的新行为而非 bug）。
  至此 `WX-MOOD-REQ-001/002` 才是真正对游戏行为生效，不再是"只是接口对得上"。
- 2026-07-06（第六次追加，收口两个副产品 bug）：
  1. Trait 的 `moodThresholdModifier` 求和接进三处真实 mood 计算（`step.ts`/
     `planning-step.ts`/`simulation-engine.ts` 均改用已经在 `dialogue-generator.ts` 验证
     过的既有函数 `thresholdModifierSumFor(traits)`，不是新写逻辑，纯粹补齐三处遗留的
     "本轮固定传 0"占位）。
  2. 上一条记录里"另开任务跟踪"的导演系统死代码 bug——`server/src/simulation/
     director.ts` 的调用点已经挪进真正会执行到的 `didAdvanceDay` 分支（与
     `maybeTriggerMentalBreak` 同一分支、同一模式），确认 `test/director-trigger.test.ts`
     仍然全绿。
  3. 过程中意外牵出的确定性回归——`simulation-engine.ts` 的 `shuffle()` 一直在用未播种的
     `Math.random()`（早就存在的问题，这次因为 `didAdvanceDay` 分支从"基本不可达"变成
     "真的每天执行"才被真正测出来）。修法：照抄 `agent-brain/decision/fallback.ts` 的
     `mulberry32` 播种 PRNG 写法，种子取
     `hashString(\`${worldName}|tick_shuffle|${absNow}\`)`（`absNow` 而非 `gameTime.day`，
     因为 `shuffle` 需要逐 tick 变化以保持"不总是先处理同一批角色"这个原始意图，而不是
     像导演那样只需要逐日变化一次）。`evidence/phase-0/baseline/baseline.json` 因为
     角色处理顺序合法地变了，按官方 `npm run make:baseline` 脚本重新生成。
  `npm run verify`：**153 files / 1258 tests 全绿，零已知失败**（较此前 153/1253 净增
  5 用例）；`test/experiment-bar-night.test.ts` 独立连跑 3 次确认稳定通过，不是巧合。
  至此本轮 Trait→Mood 全部工作（含意外牵出的两个既有 bug）收口。
