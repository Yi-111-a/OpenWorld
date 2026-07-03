# spec/022 — 活小镇 第三步·涌现验收实验（harness + 三实验 + hearsay 攻击惩罚规则）

- 状态：approved → 实现中
- 关联：`docs/living-town-plan.md`（§5 第三步「涌现验收」、§4.3 关系规则表）、`spec/020`（关系系统）、`spec/021`（八卦溯源）、`spec/018`（WX_AGENT_BRAIN 门控先例）
- 前置：活小镇第一/二步已收口（god/whisper 注入、sandbox-chat 无副作用访谈、`GET /api/diffusion/:tag`、`GET /api/relationships`、skip-to-morning、确定性八卦兜底），门禁 exit 0。
- 红线：
  - `WX-SEC-REQ-001`——LLM 输出永不直接改权威状态。本 spec 新增的 hearsay 攻击惩罚是**纯规则**（事件/记忆 → 确定性映射），LLM 不参与；实验访谈用的「回声」LLM 替身只回显 prompt，零状态写入。
  - **离线可验证**：三个实验全部确定性进 CI（无 key、无外网，`fetchCalls===0` 逐实验断言）。
  - **门控默认关**：新规则沿用 `WX_AGENT_BRAIN!=="1"` 即完全 no-op 的既有模式（spec/020 §0），基线世界字节不变。
  - **不改禁区**：`server/src/index.ts`、`simulation-engine.ts`、`dialogue-generator.ts`、`agent-brain/planning/**`、`client/**` 零改动；`harness/requirement-traceability.json` 条目写任务汇报，不直接改。

## 0. 背景与目标

第三步回答一个问题：**前两步搭的社会机器（作息 → 碰面 → 对话 → 八卦 → 关系）在不加人工剧本的情况下，能不能自己长出社会现象？**
斯坦福 Generative Agents 的验收范式是：注入一颗种子信息 → 让世界自己跑 → **访谈**每个居民（不是查库），统计谁"问得出来"。本 spec 落地该范式的确定性版本：

1. 「酒吧之夜」口口相传（信息扩散 + 代际 + 访谈）；
2. 关系图密度随时间增长（社会网络成形）；
3. 坏名声传得比人快（hearsay 获知好友被攻击 → 对施暴者好感下降，未在场者也会讨厌施暴者）。

其中 ③ 需要补一条 spec/020 §1 规则表已列出但当期未实现的规则（方案 §4.3「目击好友被攻击(对施暴者) −15，走感知/八卦」）。**归属说明**：该规则在本 spec 以 `WX-EXP-REQ-003` 正式立项并实现（spec/020 的 WX-REL-REQ-003 保持原验收范围不变，不回改其 AC）。

## 1. 实验 harness（`test/helpers/emergence-experiment.ts`）

`runEmergenceExperiment(opts)`：种子注入 → 跑 N 游戏日 → 批量访谈 → 度量，三实验共用。

- **确定性**：`bootstrapOfflineWorld` 之上新增两个 opt-in（`test/helpers/world-harness.ts`，缺省关闭、既有测试零变化）：
  - `dbPath`——跨游戏日推进会触发日终快照（按 DB 文件复制），`:memory:` 库无法复制 → 多日实验用临时目录文件 DB；
  - `seedIds`——把 `crypto.getRandomValues`（nanoid 熵源）替换为按 seed 复位的 PRNG。理由：确定性八卦兜底在 importance 并列时按**记忆 id 字典序**打破平局（`gossip.ts pickGossipCandidate`），不播种 id 时同一实验两跑可能传播出不同内容。播种后**同 seed 两跑结果 JSON 逐字节一致**（实测断言）。
  - 另：同进程多次 bootstrap 时复位各模块级「已检测列/已注册」缓存（`__reset*ForTests` 全套），避免上一个 DB 的检测结果泄漏。
- **多日 fixture**：`test/helpers/multimap-world.ts` 新增 `multiDay`（scene.multiDay.enabled）与 `relationships`（写 `config/relationships.json` 出生关系种子）两个 opt-in，缺省关闭。
- **生产等价接线**（不 import `index.ts`）：出生关系懒播种（`seedFromWorldConfig`，幂等）+ 每 tick 后 `scanHearsayForRelationshipPenalties()` + `scanAndApplyNewEvents()`（镜像路由层 tick_events 订阅 + 读路径水位线扫描）。
- **注入**：镜像 `POST /api/god/whisper` 的 addMemory 契约（type=observation、tags 含 `god`/`whisper`/实验 tag）。
- **推进**：循环既有 `simulateTick()` 直到目标日 tick0（`fast-forward-core.ts` 同款语义 + 硬上限防死循环）。
- **访谈**：走**真实 `sandbox-chat` 路由**（express + supertest + appContext 接线）+ 确定性「回声」LLM 替身（回复=组装后的完整 prompt 文本）。prompt 的记忆块由 sandbox-chat 真实代码路径用**角色自己的** `retrieveMemories` 检索注入，因此「回复命中关键词」⇔「这个角色被问的时候答得出来」——行为级断言，非查库。
- **产出**：可序列化结果对象（扩散 knownBy/curve、逐日对话数与去重无向对、逐日密度、访谈命中表、关系边表、攻击语义 hearsay 持有者、hearsay 惩罚计数、fetchCalls），**无随机 id、无本机绝对路径**。
- **两跑逐字节一致的比较面（如实说明）**：比较面 = 上述结果对象全部字段。回声回复**全文/长度不在结果对象内**：回复=完整 prompt，其记忆块的**同分寒暄 hearsay**（importance/recency 完全并列的"和某某聊了几句"）在 top-K 排序取舍受引擎内部（禁改文件）并发交错影响，逐 run 可能选中不同的同分条目；实测所有验收度量（扩散/代际/访谈命中/密度/关系/惩罚计数）不受其影响、跨 run 逐字节稳定。`includeReplyText` 仅供调试/证据，不进断言。
- **访谈提问的分词约束**：sandbox-chat 的记忆检索关键词按空白/标点切分，中文整句会切成与记忆内容零重叠的长块——话题词须以空白独立成词；且**提问中绝不含完整断言关键词**（回声回复包含提问本身，否则命中即空断言）。

## 2. 三个实验的世界选择（如实说明）

| 实验 | 世界 | 理由 |
|---|---|---|
| ① 酒吧之夜 | `createMultimapWorldDir` 密集 fixture：6 NPC 全落 `cell_0_0`（单点同位）、96 tick/日、multiDay | 单点同位 + 最近邻择伴（id 字典序破平）形成**枢纽拓扑**：字典序最小的 NPC 成为对话枢纽。种子注入非枢纽 NPC → 一跳进枢纽（gen1）→ 枢纽广播（gen2）——2 游戏日内可达知晓≥3 且 gen≥2 |
| ② 关系密度 | 内置 6-NPC 世界 `library/worlds/world_2026-04-19T08-31-24`（28 tick/日、多点分布） | **枢纽拓扑下关系图第 1 日即饱和（D1=D2=D3），密度增长在单点同位 fixture 上不可观测**——增长需要空间分布使碰面对随日推移变化。此世界是功能真实随附的世界，3 日实测 D1<D2<D3 严格递增。此处与实验①不同世界属实验设计所需，如实公开（原任务表述为"同世界"；若强行同世界，①与②的验收线互斥——见上） |
| ③ 坏名声 | `createMultimapWorldDir` 密集 fixture：4 NPC 全落 `cell_0_0` + `relationships.json` 种子（C↔B 朋友） | 受害者取字典序最小 id 成为对话枢纽 → 被攻击记忆（importance 8 > 对话记忆 5）在其每场对话中优先传播 → 未在场的 C 经 hearsay 获知 |

## 3. hearsay 攻击惩罚规则（实验③的生产代码）

数据流（全确定性、零 LLM）：

```
A 经命令层攻击 B（combat-service.attack → combat_attack 事件）
  → relationship-listener 处理事件时（门控开、按事件 id 去重）：
      a) 既有：B→A affinity -40 / familiarity +2（spec/020）
      b) 新增：给 B 写一条亲历记忆（type=experience、importance=8、
         tags=["combat","attack:<A>","victim:<B>"]，内容确定性模板、不经 LLM）
  → B 与 C 对话 finalize（确定性八卦兜底）：B 的最高 importance 记忆=遭遇记忆
     → C 获得带溯源 hearsay，源记忆 tags 透传（gossip.ts sourceTags）
  → scanHearsayForRelationshipPenalties()（tick 后 / 读路径，按记忆 id 去重）：
     hearsay 持有者 ∉ {施暴者,受害者} 且 持有者对受害者标签 ∈ {朋友,恋人}
     → 持有者对施暴者 affinity -15（负向来源，不受每日封顶），状态机重判
```

纯函数与常量（`server/src/core/relationship.ts`）：`HEARSAY_FRIEND_ATTACKED_AFFINITY_DELTA=-15`、`HEARSAY_ATTACK_FRIEND_LABELS=["朋友","恋人"]`、`buildAttackMemoryTags`、`parseAttackMemoryTags`、`resolveHearsayAttackPenalty`。
编排（`server/src/simulation/relationship-listener.ts`）：`writeVictimAttackMemory`（combat_attack 分支内，事件 id 去重）、`scanHearsayForRelationshipPenalties`（LIKE 粗筛 + 应用层精确解析，`relationship_processed_events` 以 `hearsay-penalty:<memoryId>` 键去重），接入既有 tick_events 订阅回调与 `scanAndApplyNewEvents()` 尾部（两条既有消费路径，`index.ts` 零改动）。

设计取舍：
- **受害者记忆由 listener 写**（而非引擎）：`simulation-engine.ts`/`combat-service.ts` 是禁区；listener 已是 combat_attack 的既有消费点，且「被攻击」正是记忆三条合法入口中的「亲身经历」。内容以角色 id 指代施暴者（listener 无 characterManager 依赖，确定性、可审计）。
- **机器可读 tags 而非解析台词**：攻击语义以 `attack:<id>`/`victim:<id>` tag 编码进源记忆，八卦兜底本就透传源 tags（WX-GOSSIP-REQ-005 同款链路），每一代 hearsay 都保留施暴者/受害者标识——不做任何自然语言解析。
- **好友判定取标签 ∈ {朋友,恋人}**（方案 §4.3 表「好友被攻击」）：出生固定标签（superior/family 等）不触发（其语义未必亲善）；当事双方不触发（受害者已计 -40，施暴者不会因听说自己打人而讨厌自己）。

## Requirements

### WX-EXP-REQ-001 「酒吧之夜」口口相传实验 + 涌现实验 harness
`test/helpers/emergence-experiment.ts`（§1）+ `test/experiment-bar-night.test.ts`：
密集 fixture（6 NPC 单点、96 tick/日、multiDay、**seed 777**），god/whisper 只给 1 个非枢纽 NPC 注入带唯一标记串与 tag `exp:bar-night` 的 importance=9 记忆 → 推进 2 游戏日 → 扩散度量 + 逐 NPC sandbox-chat 访谈。
seed 是实验参数；选择标准（如实说明）：扩散须**部分**渗透——seed 扫描（424242/1/7/42/99/777/2026/12345/31337/55555）显示非注入者知晓 2~5 人不等（全部 maxGen=2），选 777（3/5）而非 2026（5/5），因为全渗透会让访谈的「未知晓者问不出来」负分支变成空断言。

**验收 WX-EXP-AC-001**：
1. 扩散：`deriveDiffusion("exp:bar-night", …)` 的 knownBy 中**除注入者外 ≥3 人**（5 人中）；
2. 代际：knownBy 中 **≥1 人 `generation≥2`**（二手的二手）；注入者本人 generation=0；
3. 曲线：`curve` 按日单调不减，末值 = knownBy 长度；
4. 访谈（斯坦福范式）：6 人逐一经真实 sandbox-chat 路由访谈，**knownBy 内的角色回复命中标记串，knownBy 外的角色回复不含标记串**（访谈命中集合 === 扩散知晓集合，双向）；
5. 确定性：同 seed 完整两跑，结果 JSON **逐字节一致**；
6. 离线：全程 `fetchCalls===0`。
- 测试 `test/experiment-bar-night.test.ts` 全过。

映射测试：**WX-EXP-TEST-001**（`test/experiment-bar-night.test.ts`）

### WX-EXP-REQ-002 关系图密度随时间增长
`test/experiment-density.test.ts`：内置 6-NPC 世界 `world_2026-04-19T08-31-24`（seed 424242）跑 3 游戏日，按「互相 familiarity>0」构无向图，D_k = 第 k 游戏日终的边数 / C(6,2)。

**验收 WX-EXP-AC-002**：
1. 单调不减：D1 ≤ D2 ≤ D3；
2. 严格增长：**D3 > D1**；
3. D1/D2/D3 数值与逐日对话对写入证据（evidence/living-town-step3/）；
4. 离线：`fetchCalls===0`。
- 测试 `test/experiment-density.test.ts` 全过。

映射测试：**WX-EXP-TEST-002**（`test/experiment-density.test.ts`）

### WX-EXP-REQ-003 坏名声传得比人快（hearsay 攻击惩罚规则 + 实验）
生产代码见 §3；实验 `test/experiment-bad-reputation.test.ts`：4 NPC 密集 fixture + `relationships.json` 种子（C↔B 朋友：affinity 50 / familiarity 20，非固定），setup 钩子中 A 经**现有命令层** `combat-service.attack(A,B)` 攻击 B（真实 `/api/attack` 同一服务），推进 1 游戏日。

**验收 WX-EXP-AC-003**：
1. 纯规则单测（表驱动）：`buildAttackMemoryTags`/`parseAttackMemoryTags` 往返一致、缺 tag/空 id → null；`resolveHearsayAttackPenalty` 仅当 持有者∉{施暴者,受害者} 且 标签∈{朋友,恋人} 时返回 `{affinity:-15, familiarity:0}`，否则 null（含 陌生人/熟人/固定标签/当事人 各拒绝分支）；
2. 受害者记忆：门控开时 combat_attack 事件处理后，B 的记忆库存在 type=experience、importance=8、tags 含 `attack:<A>`/`victim:<B>` 的记忆，**同一事件重复扫描不重复写**（事件 id 去重）；门控关时零写入；
3. 端到端：推进 1 游戏日后——未在场的 C（B 的朋友）持有带攻击语义 tags 的 hearsay（B 的遭遇记忆 importance=8 > 寒暄 5，一跳传播对 id 平局鲁棒），且 **C→A affinity < 0** 且 ≤ -9（-15 + 当日正向封顶上限 +6），而实验开始前 C→A = 0；非好友旁观者 D **无论是否恰好听说**（D 的二跳获知取决于 importance 并列时的 id 平局，非确定性面）D→A 的 affinity ≥ 0（好友门控生效；「显式持有同款 hearsay 的非好友不受罚」由 AC-003.1/003.4 层显式 fixture 覆盖）；B→A 保持既有 -40 路径（数值 ≤ -40+每日正向封顶）；
4. 幂等：`scanHearsayForRelationshipPenalties()` 追加调用返回 `{applied:0}` 且数值不再变化（记忆 id 去重）；
5. 离线：`fetchCalls===0`。
- 测试 `test/experiment-bad-reputation.test.ts` 全过。

映射测试：**WX-EXP-TEST-003**（`test/experiment-bad-reputation.test.ts`）

## 证据要求（evidence/living-town-step3/）

真实执行产物（照 evidence 既有格式）：`manifest.json`（command/cwd/utc/gitCommit/node/exitCode）+ `experiments.json`（三实验完整结果对象：知晓率、代际分布、访谈命中表、D1–D3、关系变化表、hearsay 惩罚计数）+ `notes.md`（阈值与世界选择说明，含实验②世界选择理由）+ `test-run-log.txt`（vitest 实跑输出）。

## 允许修改路径
- `test/experiment-*.test.ts`（新）
- `test/helpers/emergence-experiment.ts`（新）、`test/helpers/world-harness.ts`、`test/helpers/multimap-world.ts`（opt-in 扩展，缺省行为不变）
- `server/src/core/relationship.ts`（仅新增 §3 纯函数与常量）
- `server/src/simulation/relationship-listener.ts`（仅新增 §3 编排 + 两个既有消费路径的尾部接线）
- `spec/022-living-town-experiments.md`（本文件）
- `evidence/living-town-step3/`（证据）

## 禁止修改路径（其他代理在改 / 红线）
- `server/src/index.ts`、`server/src/simulation/simulation-engine.ts`、`server/src/simulation/dialogue-generator.ts`、`server/src/agent-brain/planning/**`、`client/**`
- `harness/requirement-traceability.json`（新增条目写任务汇报）
- 端口 3100/3200 上正在运行的实例（自测一律临时端口/世界拷贝/临时 DB）
