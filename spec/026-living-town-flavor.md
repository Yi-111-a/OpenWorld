# spec/026 — 活小镇 台词赛博朋克味修复：世界观卡 + 人设润色 + 记忆检索地点钩子

- 状态：approved（规划）→ 实现中
- 关联：`docs/living-town-plan.md`、`harness/requirement-traceability.json`
- 前置：Phase 0–16 已 verified；活小镇一~三步（作息计划/模型路由/记忆隔离/关系系统/八卦传播/涌现实验 harness/
  演出层）已实现并 commit（HEAD 干净，`fa3128c`）。
- 红线：
  - `WX-SEC-REQ-001`——LLM 输出永不直接改权威状态；本规格只改 prompt 组装（输入侧），不新增任何写权威
    状态的路径。
  - **离线可验证**：`WX_OFFLINE=1` 时 offline provider 的确定性输出与 prompt 文本内容无关（`offline-provider.ts`
    按 `taskType` 返回固定结构化占位），因此新增的世界观段/人设段只改变**发给模型的 prompt**，不改变离线
    路径的输出字节——`npm run verify` 必须保持全绿、且既有 baseline 逐字节断言测试不受影响。
  - **通用化**：不得把"赛博朋克""运河区"等本世界专有内容硬编码进 `prompt-builder.ts`/`dialogue-generator.ts`
    等生产代码；世界观段的内容完全来自 `world.json` 的 `worldDescription`/`worldSocialContext`/`originalPrompt`
    字段，缺失时整段省略，其他世界（如江南水乡、现代都市）同样适用。
  - 不改 `characters/*.json`（另一代理在加字段）、不改 `core/locations.ts`（另一代理在建）、不改
    `server/src/index.ts`、`agent-brain/planning/**`、`client/**`、`simulation-engine.ts`、追踪矩阵之外的
    任何 harness 文件。

## 0. 背景：现状排查

用户实测「结构城·运河区」（`output/worlds/structure-play`，赛博朋克近未来运河区设定）的活小镇台词后，
发现 NPC 说出"带虾皮调汤底"这类江南水乡食物元素——与世界设定（霓虹、义体改装、企业阴影、走私、雨夜）
完全不符。排查 prompt 组装链结论如下：

### 0.1 各 prompt 用什么模板、注入了哪些段

`server/src/llm/prompt-builder.ts` 的 `PromptBuilder` 从 `server/configs/prompts/*.md` 加载模板，
`{{变量}}` 占位符替换。当前各模板与其注入段：

| 模板文件 | 调用方 | 注入 `worldSocialContext`？ | 注入人设段 |
|---|---|---|---|
| `reactive-decision.md` | `decision-maker.ts` → `buildReactiveDecisionMessages` | 是 | `speakingStyle` + `iconicCuesBlock` |
| `dialogue.md` | （批量对话，非当前主路径）`buildDialogueMessages` | 是 | `styleA/styleB` |
| `dialogue-turn.md` | `dialogue-generator.ts` → `buildDialogueTurnMessages`（默认路径） | 是 | `styleA/styleB` + `iconicCuesBlock` |
| `dialogue-turn-speaker.md` | `dialogue-generator.ts` → `buildDialogueTurnMessagesForSpeaker`（`WX_MEMORY_ISOLATION=1` 路径） | 是 | `speakerStyle` + `iconicCuesBlock` |
| `dialogue-finalize.md` | `dialogue-generator.ts` → `buildDialogueFinalizeMessages` | 是 | 无（仅总结，不需要） |
| `diary.md` | `buildDiaryMessages` | **否** | `speakingStyle` |
| `reflection.md` | `buildReflectionMessages` | **否** | 无 |
| `sandbox-chat.md` | `buildSandboxChatMessages`（第四面墙/沙盒对话） | **否** | `speakingStyle`+`coreMotivation`+`iconicCuesBlock` |
| `micro-reflection.md` | `buildMicroReflectionMessages` | **否** | 无（仅 role，无 style） |
| `memory-eval.md` | `buildMemoryEvalMessages` | 不适用（无角色视角） | 无 |

`agent-brain/planning/**` 下的日程计划个性化（`DailyPlanClient.personalize`）**不在本规格改动范围内**——
其 prompt 组装/模板文件当前不存在于 `server/configs/prompts/`（`TEMPLATE_NAMES` 未列入 `daily_plan`），
接口定义与实现由另一并行任务负责，本规格不跨界触碰 `agent-brain/planning/**`。

### 0.2 世界观是否已进 prompt？为什么仍跑偏

`server/src/core/world-manager.ts` 的 `buildWorldSocialContext()`（第 1064 行）已经把 `world.json` 的
`worldSocialContext` 字段（缺失时回退 `worldDescription`，再缺失则回退通用兜底句）注入 `dialogue-turn`/
`dialogue-turn-speaker`/`dialogue`/`dialogue-finalize`/`reactive-decision` 五个模板的 `{{worldSocialContext}}`
段。以「结构城·运河区」为例，该字段**内容确实是赛博�judgment朋克风味**（"街区与码头之间隔着一条运河，白天跑
单帮的、夜里做灰生意的都从桥上过；生面孔先被打量，再被搭话"）——即世界观文本本身没有缺失，问题出在两处：

1. **只是"底色"，没有硬约束**。每个模板都明确指示"世界背景只作为处事底色，不要机械复述设定"
   （如 `dialogue-turn.md` 第 64/73 行），这是为了防止 AI 把设定当台词复读，但代价是模型在生成
   具体意象（食物、称谓、器物）时**没有任何显式的"禁止跨时代元素"约束**，容易退化到训练数据里
   最常见的"中国古风水乡"刻板意象。
2. **人设卡完全没有赛博朋克专属细节**。`server/src/utils/config-loader.ts` 的
   `normalizeCharacterProfile()`（第 146-150 行）里 `speakingStyle` 的取值优先级是
   `raw.speakingStyle || raw.socialStyle || raw.personality || "自然、贴近角色设定"`；而
   `structure-play` 世界的 6 个 NPC 档案（`output/worlds/structure-play/config/characters/npc_*.json`）
   均**没有 `speakingStyle`/`personality` 字段**，`role`（如"酒吧老板""码头调度""夜市摊主"）与
   `coreMotivation`（如"把店开成街区情报枢纽"）虽点出了赛博朋克职业外壳，但完全没有说话方式、口头禅、
   关切点上的赛博朋克质感——模型只能靠 `appearanceHint`（"深红围裙，机械左眼"）和 `role` 字面推断，
   容易在具体台词细节（食物、日常物件）上退回通用刻板印象。

结论：**注入链路本身没有缺陷（`worldSocialContext` 确实进了 prompt），需要补的是（a）显式的硬性风格
约束 + 反例清单，和（b）人设卡里赛博朋克专属的说话方式/口头禅/关切点**，两者共同作用才能让"底色"真正
影响台词的具体意象选择，而不仅仅是语气。

## 1. Requirements

### WX-FLAVOR-REQ-001 世界观卡注入（对话与反思类 prompt）

`server/src/llm/prompt-builder.ts` 新增世界观段组装：给定 `worldDescription`/`worldSocialContext`/
`originalPrompt`（均可选、来自 `WorldManager`），组装出一段：

```
## 世界观
{{世界描述文本}}

台词与内心活动必须符合这个世界的时代/科技/社会语感，不要出现与设定明显不符的元素（例如错误时代的
称谓、食物、器物、机构）。
```

- 世界描述文本来源优先级：`worldSocialContext` > `worldDescription` > `originalPrompt`；三者都为空/空白
  → **整段省略**（不注入任何"世界观"标题或硬性约束句，模板对应占位符解析为空字符串），不硬编码任何
  默认世界观兜底文案进这一段（区别于 `world-manager.ts` 已有的 `worldSocialContext` 通用兜底句——那是
  "处事底色"，本段是新增的、更强的"时代一致性硬约束"，两者分工不同、共存不冲突）。
- 硬性约束句本身**通用**，不含任何"赛博朋克""运河"等专有词——用"这个世界的时代/科技/社会语感"这种
  可套用到任意世界设定的措辞，`prompt-builder.ts` 源码里不得出现世界专有名词。
- 接入点：`dialogue-turn.md`、`dialogue-turn-speaker.md`、`dialogue.md`、`dialogue-finalize.md`、
  `reactive-decision.md`、`diary.md`、`reflection.md` 七个模板新增 `{{worldviewCard}}` 占位符
  （与既有 `{{worldSocialContext}}` 并存，`worldSocialContext` 保留原有"底色"语义与措辞不变，
  `worldviewCard` 是新增的强约束段）。
- `sandbox-chat.md`/`micro-reflection.md`/`memory-eval.md` **不改**（沙盒对话是第四面墙场景，
  微反思/记忆评估不涉及具体台词意象生成，超出本次修复范围，避免无关改动）。

**验收 WX-FLAVOR-AC-001**：
1. `world.json` 的 `worldSocialContext`/`worldDescription`/`originalPrompt` 全部缺失 → 组装出的
   `worldviewCard` 为空字符串，对应模板段整体不可见（无孤立标题）。
2. 任一字段非空 → `worldviewCard` 含该文本 + 硬性约束句（"时代/科技/社会语感"等通用措辞，不含任何
   世界专有名词的字面量）。
3. `dialogue-turn`/`dialogue-turn-speaker`/`dialogue`/`dialogue-finalize`/`reactive-decision`/`diary`/
   `reflection` 七个模板组装后的最终 prompt 文本均含 `worldviewCard` 内容（`sandbox-chat`/
   `micro-reflection`/`memory-eval` 不含，验证未越界）。

### WX-FLAVOR-REQ-002 人设卡注入与润色（`personas.json` 约定 + 一次性润色脚本）

**a. 新约定文件** `<worldDir>/config/personas.json`：

```json
{
  "npc_1": {
    "speakingStyle": "……",
    "catchphrases": ["……", "……"],
    "concerns": ["……", "……"],
    "cyberpunkTraits": "……"
  }
}
```

- `PromptBuilder`/`CharacterProfile` 组装人设段时，若 `personas.json` 中存在该 NPC 的条目，
  其 `speakingStyle` **优先于**档案（`characters/*.json`）里的素体 `speakingStyle`/`personality`
  字段；`catchphrases`/`concerns`/`cyberpunkTraits` 作为人设段的补充小节一并注入。
  档案字段始终保底（`personas.json` 缺该 NPC 条目、或整个文件不存在 → 现状行为字节不变，
  完全走 `normalizeCharacterProfile()` 现有优先级）。
- 字段名 `cyberpunkTraits` 虽字面提及"cyberpunk"，但仅作为**本世界这次润色产出的可选字段名**；
  加载/合并逻辑本身对字段值内容不做任何硬编码假设，一个奇幻世界的 `personas.json` 完全可以把
  `cyberpunkTraits` 留空或不填而只用 `speakingStyle`/`catchphrases`/`concerns`——**读取代码不因
  字段名而特化任何世界专有行为**，只是不做通用化改名以避免过度设计（下一个真正跑其他题材世界的人
  可按需扩展字段命名）。
- 加载位置：`server/src/utils/config-loader.ts`（本已是 `normalizeCharacterProfile` 所在文件，
  在我允许修改范围内，因为 `prompt-builder.ts` 需要的合并数据源必须在 profile 归一化处接入）。

**b. 一次性润色脚本** `server/scripts/polish-personas.mjs`：
- 读取 `<worldDir>/config/characters/*.json`（现有 6 个 NPC：老周/小蕾/陈叔/阿海/苏姐/铁锤）的
  `name`/`role`/`appearanceHint`/`coreMotivation`，读取 `world.json` 的 `worldSocialContext`/
  `worldDescription`，调用真实 LLM（复用 `server/src/llm/llm-client.ts` 的 `LLMClient` + 现有
  `SIMULATION_*` env，`.env` 已配置有效 key）批量产出赛博朋克版人设卡。
- LLM 调用失败（网络错误/解析失败/schema 校验不过）→ **不写文件、不静默降级、不伪造产出**，
  非零退出并打印错误（工具脚本，不进 CI，允许人工重跑）。
- 产出写入 `output/worlds/structure-play/config/personas.json`（仅此一个 worldDir，脚本本身
  参数化 `worldDir` 但本次只跑一次真实润色）。
- 不进 `npm run test`/`npm run verify` 自动化路径（纯人工触发的一次性工具，符合 CLAUDE.md
  "真实模型路径 env 门控、可降级、不进 CI"——此处降级语义是"整条命令失败退出"而非"输出假数据"）。

**验收 WX-FLAVOR-AC-002**：
1. `personas.json` 不存在 → `normalizeCharacterProfile` 产出的 `speakingStyle` 与改动前逐字节相同
   （回归断言）。
2. `personas.json` 存在且含某 NPC 条目 → 该 NPC 最终 `speakingStyle` 取自 `personas.json`，
   档案原字段被忽略；`catchphrases`/`concerns`/`cyberpunkTraits` 出现在人设段文本中。
3. `personas.json` 存在但**不含**某 NPC 条目 → 该 NPC 走档案原字段（混合场景不报错、不误合并）。
4. 人工审核：`personas.json` 六人卡片全文——每人有辨识度（不可互换）、无穿帮（无水乡/古代意象）。

### WX-FLAVOR-REQ-003 地点卡注入钩子（与地点系统代理的接缝）

`server/src/simulation/dialogue-generator.ts` 的 `DialogueGenerator` 构造函数新增**可选**依赖：

```ts
type LocationCard = { name: string; purpose: string; owner?: string } | null;

constructor(
  llmClient: LLMClient,
  promptBuilder: PromptBuilder,
  characterManager: CharacterManager,
  worldManager: WorldManager,
  deps?: {
    locationCardProvider?: (mapId: string | null | undefined, x: number, y: number) => LocationCard;
  },
)
```

- `deps` 整体可选、`locationCardProvider` 也可选；**不传 = 现状**（不注入任何地点行，字节不变）。
- 有提供时，`buildDialogueContext` 调用 `locationCardProvider(mapId, x, y)`（`x`/`y` 当前从
  `characterManager.getState(initiatorId)` 能取到的位置信息取值；本仓库当前 `CharacterState`
  无独立 x/y 字段时，先传 `0, 0` 占位——真实坐标接线由拿到地点系统真实签名的主控完成，
  本规格只保证钩子形状与"有 provider 时确实被调用并注入"的行为）。
- 返回非 `null` → 在 turn/finalize prompt 组装的变量里增加一行：
  `"你现在在【{{name}}】——{{purpose}}"`（`owner` 有值时追加"，由 {{owner}} 打理"）。
- **不 import 地点系统模块**（`core/locations.ts` 由另一代理并行开发中，本规格完全通过参数注入
  解耦，避免跨模块编译期依赖冲突）。
- 接线到 `app-context.ts`/`simulation-engine.ts` 真正构造 `DialogueGenerator` 处，归主控完成——
  本规格只交付函数签名 + 一个用 fake provider 的测试证明"有 provider 时地点行确实出现在最终
  prompt 里、无 provider 时不出现"。

**验收 WX-FLAVOR-AC-003**：
1. 不传 `deps`/`locationCardProvider` → 组装出的 prompt 与改动前逐字节相同。
2. 传入 fake provider（返回固定 `{name,purpose,owner}`）→ 最终 dialogue-turn prompt 文本含
   `"你现在在【<name>】——<purpose>"` 行。
3. provider 返回 `null` → 不注入该行（不出现空行/占位符残留）。

## 2. 验收（整体）

**WX-FLAVOR-AC-004（离线全链路零破坏）**：
- `WX_OFFLINE=1` 下 `npm run test`（vitest 全量）与 `npm run verify` 全绿，exit code 0；
  既有涉及 `dialogue-turn`/`reactive-decision`/`diary`/`reflection` prompt 内容的任何既有测试
  （若存在逐字节 prompt 快照）不因新增 `worldviewCard`/`personas.json` 合并逻辑而失败——
  新增字段/段落在无 `world.json` 世界观字段、无 `personas.json`、无 `locationCardProvider` 时
  均为空/不改变现有输出。

**WX-FLAVOR-AC-005（prompt 快照测试）**：
- 新增测试：用固定输入组装一次 `dialogue-turn` prompt，断言其同时包含：
  世界观段（硬性约束句关键词）、人设卡段（来自 fake `personas.json` 数据的 `catchphrases`/
  `cyberpunkTraits`）、（传入 fake locationCardProvider 时）地点行。

**WX-FLAVOR-AC-006（在线抽查，人工/一次性，不进 CI）**：
- 临时服（临时端口 + `structure-play` 世界拷贝，不设 `WX_OFFLINE`，`WX_AGENT_BRAIN=1`）跑
  4-6 个 tick，抽取 5 句真实台词人工判断：应体现赛博朋克近未来语感（义体、通讯植入、无人机、
  企业、黑市等任一意象自然出现），不应出现水乡/古代/农耕时代元素。结果记入任务汇报，
  不写入自动化断言（真实 LLM 输出不可逐字节复现，不适合做 CI 断言）。

## 3. 变更范围

**允许修改**：
- `server/src/llm/prompt-builder.ts`（世界观卡组装 + 人设卡合并注入）
- `server/src/utils/config-loader.ts`（`personas.json` 加载 + 与档案合并，仅新增函数/新增可选
  合并步骤，不改变 `personas.json` 缺失时的既有行为）
- `server/configs/prompts/dialogue.md`、`dialogue-turn.md`、`dialogue-turn-speaker.md`、
  `dialogue-finalize.md`、`reactive-decision.md`、`diary.md`、`reflection.md`（新增
  `{{worldviewCard}}`/人设补充占位符）
- `server/src/simulation/dialogue-generator.ts`（`buildDialogueContext` 组装新增字段 +
  `locationCardProvider` 钩子，仅 prompt 组装部分）
- 新建 `output/worlds/structure-play/config/personas.json`（润色产出）
- 新建 `server/scripts/polish-personas.mjs`（一次性工具脚本）
- 新建 `test/` 下与本规格对应的测试文件
- 本文件

**禁止修改**：`server/src/index.ts`、`agent-brain/planning/**`、`core/locations.ts`、
`output/worlds/structure-play/config/characters/*.json` 与 `world.json`、`client/**`、
`server/src/simulation/simulation-engine.ts`、`harness/requirement-traceability.json`
（本次只在汇报中列出待加条目，由用户/主控决定何时合入）。

## 4. 变更记录

- 2026-07-04：初稿，基于用户实测反馈（赛博朋克世界台词出现水乡食物元素）建立本规格，
  排查结论见 §0。
