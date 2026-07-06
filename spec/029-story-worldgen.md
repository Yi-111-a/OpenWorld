# spec/029 — 造世界时生成势力划分 + 世界简介 + 主线任务大纲

- 状态：approved（规划）→ 实现中
- 关联：`spec/007`（任务系统，`WX-QUEST-REQ-001~011`，本 spec 产出的主线大纲最终经
  `quest-seed.ts` 落成真正的 `quests` 行）、`orchestrator/`（一句话生成世界的主管线）、
  `generators/economy/src/occupations.mjs`（确定性库+关键词/哈希选取的既有模式，本 spec 照抄）
- 前置：Phase 0–15 + Phase 7 任务系统（含 `WX-QUEST-REQ-010/011`）已在工作树，门禁 exit 0。
- 范围：仅 `orchestrator/` 的世界设计生成/落地 + `server/src/types/character.ts` 加一个可选字段 +
  `server/src/services/quest-seed.ts` 加一个读取函数。**不改** `server/src/core/quests.ts`/
  `quest-store.ts` 的任务规则本身（那是 `WX-QUEST-REQ-011` 的范围）、不改
  `generators/worldgen/`（那是另一条独立的 grid 造世界管线，本 spec 只覆盖 `npm run create` 实际
  走的主管线 `orchestrator/src/index.mjs`）。
- 红线沿用：
  - `WX-SEC-REQ-001` —— LLM 只产创意层内容（势力名字/立场/世界简介文案/主线大纲的标题描述），
    从 LLM 输出映射成真正游戏实体（NPC 势力标签、`quests` 表记录）全部是确定性代码，LLM 不直接
    写权威状态。
  - 离线可验证：`npm run verify`（无 key 无外网）全绿；`WX_OFFLINE=1` 或缺 key 时走确定性兜底库
    （镜像 `test/offline-deterministic.test.ts` 已验证的 `chatJSON` 离线占位 + `normalizeWorldDesign`
    兜底填充模式），同输入两次生成逐字段一致。
  - 向后兼容：没有 `config/quests.json`/角色配置无 `faction` 字段的既有世界（`test/fixtures/
    baseline-world`、`output/worlds/*` 已生成的世界、`library/worlds/*`）必须继续原样加载、
    一切既有测试/证据不受影响——新字段/新文件缺失时全部优雅降级为"无势力/无主线"。
  - 不破坏 Phase 0–15 与活小镇/任务系统任何既有测试/证据。

## 0. 背景（不要重新排查）

`npm run create`（`orchestrator/src/index.mjs`）是实际的"一句话生成世界"入口，管线是
`world-designer.mjs`（调 `chatJSON` 让 LLM 出创意层 `WorldDesign` 原始 JSON）→
`world-design-utils.mjs` 的 `normalizeWorldDesign`（纯函数，把 LLM 原始输出/离线占位对象规整为
带默认值的合法 `WorldDesign`）→ `config-generator.mjs`（把规整后的 `WorldDesign` 落成
`config/world.json` + 每个角色一份 JSON）。`chatJSON`（`orchestrator/src/models/llm-client.mjs`）
自己就有离线分支（`WX_OFFLINE=1` 或缺 key 时返回确定性占位对象，`{offline:true}` 标记，已有
`test/offline-deterministic.test.ts` 覆盖），`normalizeWorldDesign` 对任何缺失字段填默认值——
这正是本 spec 新增三个字段（势力/简介/主线大纲）该挂的地方：LLM 给了就用 LLM 给的（仍经
`normalizeWorldDesign` 校验/纠偏），没给（离线或 LLM 漏答）就用确定性库兜底。

`generators/economy/src/occupations.mjs` 是本 spec 抄的模式：一份固定 `OCCUPATIONS` 库
（id/中文名/英文名/关键词/货物）+ `occupationFor(text)` 关键词匹配 + 兜底默认项，零 LLM 参与。

## 1. WorldDesign 扩展三字段（WX-STORY-REQ-001）

### WX-STORY-REQ-001 势力划分 + 世界简介 + 主线任务大纲（创意层，纯规整/兜底）
**状态：** approved
**描述：**
- `world-design-utils.mjs` 的 `normalizeWorldDesign(rawDesign)` 新增规整/填充三个字段：
  - `factions: Array<{ id: string; name: string; stance: string; description: string }>`
    （2~3 个）。LLM 给出的原始字段按现有"未知字段丢弃、缺字段兜底"的规整惯例逐项校验；
    数量不在 [2,3] 或字段缺失时，整体回退到确定性库。
  - `worldBlurb: string`——一段"这个世界能干什么"的简介文案（同 `worldDescription` 一样
    是纯展示文本，不参与任何 gameplay 判定）。
  - `mainQuestChain: Array<{ id: string; title: string; description: string;
    type: "fetch" | "deliver" | "talk"; giverId: string; itemName?: string; targetId?: string }>`
    （3~5 段，顺序即链顺序）。`giverId`/`targetId` 必须是 `normalizedDesign.characters[]` 里
    真实存在的角色 id（校验：不存在则整条链回退确定性库，不允许半生成的悬空引用）。
- 新文件 `orchestrator/src/faction-library.mjs`：
  - `DEFAULT_FACTIONS(contentLanguage)`——固定 2~3 个势力（zh/en 双语文案，如"官府/江湖帮派"或
    "the authorities / the underworld"），纯数据。
  - `DEFAULT_QUEST_CHAIN_TEMPLATE(contentLanguage)`——固定 3~5 段主线骨架（标题/描述模板 +
    每段的 `type`），纯数据，不含具体 `giverId`（骨架，不是最终产物）。
  - `instantiateQuestChain(template, characters, worldNameSeed)`——纯函数：用
    `fnv1aHex(worldNameSeed)`（镜像 `generators/worldgen/design.mjs` 的 `buildFakeWorldDesign`
    同款种子化选取手法）确定性地从 `characters[]` 里选 giver/target，把骨架模板实例化成完整的
    `mainQuestChain`；同输入必产同输出。
  - `assignFactions(factions, characters, worldNameSeed)`——纯函数：确定性地（同样哈希种子化，
    非随机）把每个角色分到一个势力 id，返回 `Record<characterId, factionId>`。
- `normalizeWorldDesign` 在 LLM/离线原始结果缺失或校验不通过时，调用上述库函数兜底填充，
  绝不抛错、绝不产出半成品。
**验收：**
- WX-STORY-AC-001a：给定固定 `worldName`/`contentLanguage`/`characters[]`，
  `instantiateQuestChain`/`assignFactions` 两次调用产出逐字段一致（确定性种子化，非随机）。
- WX-STORY-AC-001b：`normalizeWorldDesign` 输入完全不含 `factions`/`worldBlurb`/`mainQuestChain`
  （模拟离线/LLM 未答）→ 输出三字段均非空、`factions.length` 在 [2,3]、
  `mainQuestChain.length` 在 [3,5]、每段 `giverId`（及 `targetId`，若存在）均是
  `characters[]` 里的真实 id。
- WX-STORY-AC-001c：`normalizeWorldDesign` 输入含合法的 LLM 生成三字段 → 原样（经规整）保留，
  不被兜底库覆盖；输入含**不合法**的三字段（数量越界/引用不存在的角色）→ 回退确定性库，
  不抛错、不产出悬空引用。
- WX-STORY-AC-001d：`WX_OFFLINE=1`/缺 key 时，两次生成同一世界描述的 `factions`/`worldBlurb`/
  `mainQuestChain` 逐字段一致，零网络请求（复用 `test/offline-deterministic.test.ts` 的既有
  离线断言模式）。
**测试映射：** WX-STORY-TEST-001（`test/faction-library.test.ts` 或等价新测试文件，纯函数级 +
`test/offline-deterministic.test.ts` 追加一条离线世界设计断言）。
**证据要求：** 纯函数确定性单测 + 离线兜底单测 + 一次真实（或离线）`npm run create` 产出世界的
`config/world.json`/角色配置人工核验快照（非必须截图，日志即可）。

## 2. 落地到生成的世界文件（WX-STORY-REQ-002）

### WX-STORY-REQ-002 势力标签 + 世界简介 + 主线大纲落盘
**状态：** approved
**描述：**
- `server/src/types/character.ts` 的 `CharacterProfile` 新增 `faction?: string | null`
  （可选，缺省 `null`，向后兼容既有 fixtures/手写测试角色）。
- `config-generator.mjs` 写每个角色配置 JSON 时，若该角色被 `assignFactions` 分到某个势力，
  写入 `faction: <factionId>`；未分到（不含此功能的旧调用路径/兜底失败）则不写该字段
  （JSON 里缺省，读出时 `undefined`/`null`，与手写的旧角色配置行为一致）。
- `config/world.json` 的 `metadata` 块新增 `factions`（同 §1 结构）与 `worldBlurb`。
- 新增 `config/quests.json`：`mainQuestChain` 落盘为一份**已经是 `QuestDraft` 形状**的数组
  （`id`：由 `` `mainquest_${worldNameSeed}_${index}` `` 之类确定性拼出，避免与
  `deriveQuestsFromMemories` 的 `quest_<hash>` id 空间冲突；`giverId`/`type`/`itemName`/
  `targetId`/`title`/`description`/`rewardGold`（按 §1 大纲 + 固定奖励公式）/
  `prerequisiteQuestId`：除第一段为 `null` 外，均指向上一段的 `id`，形成链）。
- 没有 `config/quests.json`（旧世界/手写 fixture）→ 后续 `WX-STORY-REQ-003`（服务端读取播种）
  优雅跳过，不影响任何既有世界加载。
**验收：**
- WX-STORY-AC-002a：跑一次世界生成（离线确定性路径），产出的每个角色配置 JSON 若被分到势力
  则含合法 `faction` 字段（值属于同一世界 `config/world.json` 的 `factions[].id` 集合）。
- WX-STORY-AC-002b：`config/quests.json` 存在且其 `mainQuestChain` 数组的 `prerequisiteQuestId`
  链首为 `null`、其余每项指向前一项 `id`，形成单向链（无环、无悬空引用）。
- WX-STORY-AC-002c：`test/fixtures/baseline-world` 等既有 fixture（无 `faction` 字段、无
  `config/quests.json`）用现有 `CharacterManager`/`WorldManager` 加载零改动、零报错
  （回归断言：既有 harness 测试全部照旧通过）。
**测试映射：** WX-STORY-TEST-002（config-generator 落盘单测 + 既有 harness 回归）。
**证据要求：** 生成一份完整世界目录 + 角色配置/`config/quests.json` 人工核验（离线确定性路径，
写进证据日志）。

## 3. 播种进 quests 表（WX-STORY-REQ-003）

### WX-STORY-REQ-003 世界加载时把主线大纲播种为真正的任务
**状态：** approved
**描述：**
- `server/src/utils/config-loader.ts` 新增 `loadMainQuestChain(): QuestDraftLike[] | null`——
  读 `config/quests.json`（镜像现有 `world.json`/`characters` 的加载模式），文件不存在/解析失败
  → 返回 `null`（不抛）。
- `server/src/services/quest-seed.ts` 新增 `seedMainQuestChain(chain, gameTime):
  number`——对 `loadMainQuestChain()` 的结果逐条 `insertQuestIfAbsent`（同 `WX-QUEST-REQ-002`
  的幂等落库；`chain` 为 `null` 时直接返回 0，不做任何事）。链上每段的 `prerequisiteQuestId`
  随 `QuestDraft` 一并落库（`WX-QUEST-REQ-011` 已支持该字段）。
- `server/src/services/app-context.ts` 世界加载时（`seedQuests(...)` 调用旁）追加调用
  `seedMainQuestChain(...)`。幂等、重启恢复（同表同幂等键，天然成立）。
**验收：**
- WX-STORY-AC-003a：含 `config/quests.json` 的世界加载后，`quests` 表出现对应的
  `mainQuestChain` 记录，`prerequisiteQuestId` 链正确落库；第二段在第一段完成前
  `resolveAcceptQuest`/`listVisibleQuests` 均判定为不可接/不可见（复用 `WX-QUEST-REQ-011`）。
- WX-STORY-AC-003b：不含 `config/quests.json` 的世界（既有 fixture/手写世界）加载后
  `seedMainQuestChain` 为纯空操作，`quests` 表不出现任何主线记录，既有行为逐字节不变。
- WX-STORY-AC-003c：重启（模拟：同一 worldDir 二次加载）不重复插入、已产生的
  `quest_progress` 不受影响。
**测试映射：** WX-STORY-TEST-003（`test/quest-chain.test.ts` 或新文件，離线 harness 驱动）。
**证据要求：** 端到端集成测试日志（生成含主线大纲的世界 → 加载 → 验证链落库与门禁生效）+
`npm run verify` 全绿快照。

## 4. 每个角色的个人目标（WX-STORY-REQ-004）

### WX-STORY-REQ-004 造世界时给每个角色生成结构化的个人目标
**状态：** approved
**描述：** 用户反馈——NPC 只按职业模板过日子，缺乏"这个人自己有点事在忙"的感觉，要求每人有自己的
目标。本 REQ 让造世界时（同 §1 的 `normalizeWorldDesign`）给每个角色额外生成一条**结构化**
（不是自由文本）的个人目标，供 `WX-QUEST-REQ-012`（专属支线任务）与 `WX-PLAN-REQ-016`
（日程"奔忙"段）消费，二者都不需要再对文本做关键词猜测——类型/物品/目标角色生成时就定好：
```
personalGoal: {
  text: string;                          // 展示文案，如"想帮闺女攒够嫁妆"
  type: "fetch" | "deliver" | "talk";
  itemName?: string;                     // fetch/deliver 用
  targetId?: string;                     // deliver/talk 用，必须是同世界另一角色的 id
}
```
- 新文件 `orchestrator/src/personal-goal-library.mjs`（镜像 `faction-library.mjs`/
  `occupations.mjs` 的确定性库模式）：`DEFAULT_GOAL_TEMPLATES(contentLanguage)`——固定若干条
  目标模板骨架（文案模板 + `type`，zh/en）；`instantiatePersonalGoal(character, allCharacters,
  worldNameSeed)`——纯函数，按 `fnv1aHex(worldNameSeed + character.id)` 确定性挑一条模板骨架，
  `type` 需要 `itemName` 时从固定小物件库取词、需要 `targetId` 时从 `allCharacters`（排除自身）
  确定性选取；同输入两次调用逐字段一致。
- `normalizeWorldDesign` 在 LLM 原始输出的每个角色对象缺失/校验不通过 `personalGoal`
  （类型不在三选一、`targetId` 指向不存在的角色等）时，用上述库函数兜底填充；LLM 给出合法
  `personalGoal` 时保留（经同样的结构/引用校验）。
- `server/src/types/character.ts` 的 `CharacterProfile` 新增
  `personalGoal?: { text: string; type: "fetch" | "deliver" | "talk"; itemName?: string;
  targetId?: string } | null`（缺省 `null`，向后兼容既有 fixtures）。
- `config-generator.mjs` 写每个角色配置 JSON 时，若该角色有实例化后的 `personalGoal`，写入该字段
  （形状与上面一致）；无则不写（旧世界行为不变）。
**验收：**
- WX-STORY-AC-004a：`instantiatePersonalGoal` 确定性（同输入两次 `toEqual`）；`type` 需要
  `targetId` 时，产出的 `targetId` 是 `allCharacters` 里除自身外的真实 id；单角色世界（无其他
  角色可选作 target）时优雅回退为 `type:'fetch'`（不依赖他人）而非产出悬空引用。
- WX-STORY-AC-004b：`normalizeWorldDesign` 输入缺失/非法 `personalGoal` → 兜底填充合法值；
  输入含合法 `personalGoal` → 原样保留。
- WX-STORY-AC-004c：生成的角色配置 JSON 含 `personalGoal` 字段（形状正确）；
  `test/fixtures/baseline-world` 等既有 fixture（无此字段）加载零改动、零报错。
**测试映射：** WX-STORY-TEST-004（`test/personal-goal-library.test.ts`）。
**证据要求：** 纯函数确定性/引用有效性单测 + `normalizeWorldDesign` 兜底/保留单测 + 落盘断言。

---

## 变更记录
- 2026-07-04：新增 spec/029（用户决策：造世界时确定势力划分 + 世界能干什么 + 主线任务大纲，
  `WX-STORY-REQ-001/002/003`），与同日新增的 `WX-QUEST-REQ-011`（任务前置链）配合，共同支撑
  "多阶段主线任务 + 按势力分的人物支线"。
- 2026-07-04（同日追加）：用户决策——"每个 NPC 目标驱动支线 + 日程段"。新增
  `WX-STORY-REQ-004`（造世界时生成结构化 `personalGoal`），配合同日新增的
  `WX-QUEST-REQ-012`（spec/007，专属支线任务）与 `WX-PLAN-REQ-016`（spec/016，日程"奔忙"段）。
