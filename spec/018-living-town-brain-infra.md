# spec/018 — 活小镇 第一步 LLM 基础设施：模型路由 + 记忆严格隔离

- 状态：approved（规划）→ 实现中
- 关联：`docs/living-town-plan.md`（§2 模型路由、§3 记忆隔离）、`harness/requirement-traceability.json`
- 前置：Phase 0–14 已 verified（移动 / 多图 / 经济 / 需求 / 生成 / 任务 / 声望 / 自主 / 战斗 / 自由智能体大脑）
- 红线：
  - `WX-SEC-REQ-001`——LLM 输出永不直接改权威状态；路由/预算/隔离只影响「怎么调模型」，不改「谁能写状态」。
  - **离线可验证**：无真实 key、无 Ollama、无外网时 `npm run verify` / `vitest run` 全绿——路由永不抛，逐级降级到 `deterministic`。
  - **无状态调用纪律**：每次 LLM 请求独立组装 messages，绝不复用会话 / KV cache / 聊天历史（这是记忆隔离的第一道墙）。
- 出处：provider 切换（OpenAI 兼容 / Ollama /v1）思路移植自 a16z AI Town（MIT）`convex/util/llm.ts`；每处搬运保留 MIT 出处注释。

## 0. 背景与目标

活小镇需要「便宜脑 / 贵脑」分档、按任务/角色路由、日预算封顶、真实付费模型可 env 门控又能离线降级。
现状：`server/src/llm/llm-client.ts` 已是 OpenAI 兼容单 provider（`${baseURL}/chat/completions`），
`offline-provider.ts` 在缺 key / `WX_OFFLINE=1` 时确定性降级，`cost-tracker.ts` 已按 taskType/角色/日记账
（`llm_call_logs` + `getDailyCost`）。本期在既有接口下面插一层**路由**，并加固**记忆隔离**（方案 §3 四道墙）。

**核心出口**：
- 存在 `<worldDir>/config/brain-routing.json` 时按其 tiers/taskOverrides/npcOverrides/budget/fallbackChain 选 provider；
  缺文件 = 全 `deterministic`（CI 默认，逐字节稳定）。
- provider 覆盖：`deepseek` / 任意 OpenAI 兼容端点 / `ollama` / `deterministic`。key 只经 `keyEnv` 引用环境变量，配置文件里不含明文 key。
- 日花费（读 `llm_call_logs`）超 `budget.dailyYuanCap` → 自动降到 `fallbackChain` 下一级并记事件；任何 provider 失败逐级降，永不抛。
- `POST /api/god/brain-routing` 校验 schema→写回 `<worldDir>/config/brain-routing.json`→热生效；`GET` 读当前配置（**脱敏**，不回显 key）。
- 记忆隔离：对话台词**按说话人分次调用**（说话者的 prompt 只带自己检索的记忆 + 双方共享的对话历史）；
  `memory_eval` 批量调用**按记忆 ID 回填校验**，对不上整批作废重跑（1 次），再失败降级默认分。
- 蓝箱子隔离测试（确定性路径进 CI）：god/whisper 给一个 NPC 注入唯一事实 → 采访其余 NPC 断言不知道 → 对话后允许知道且记忆库存在带溯源的 hearsay。

**非目标（不在本期）**：真实付费 API 进 CI/字节断言；embedding 重构；关系系统 / 八卦在线生成 / 快进档 / 作息层（属活小镇后续步）。

## 1. 路由配置 schema（`<worldDir>/config/brain-routing.json`）

```jsonc
{
  "tiers": {
    "chat":       { "provider": "ollama",   "model": "qwen2.5:7b", "baseUrl": "http://localhost:11434/v1" },
    "deliberate": { "provider": "deepseek", "model": "deepseek-chat", "keyEnv": "DEEPSEEK_API_KEY" }
  },
  "taskOverrides":  { "daily_plan": "chat", "reflection": "deliberate", "dialogue_turn": "chat", "dialogue_finalize": "deliberate" },
  "npcOverrides":   { "npc_1": { "dialogue_turn": "deliberate" } },
  "budget":         { "dailyYuanCap": 5, "onExceed": "degrade" },
  "fallbackChain":  ["configured", "ollama", "deterministic"]
}
```

- `provider ∈ { deepseek, openai-compatible, ollama, deterministic }`；`deepseek` 隐含 `baseUrl=https://api.deepseek.com/v1`、`keyEnv=DEEPSEEK_API_KEY`（可覆写）。
- `keyEnv`：读 `process.env[keyEnv]`；缺失或空 → 该 tier 视为无 key → 自动走 fallbackChain。**配置文件不含 `apiKey` 明文**（若含则加载时剥离并记 warning）。
- 缺文件 / 解析失败 / schema 非法 → 全 `deterministic`（不抛）。

---

## Requirements

### WX-BRAIN-REQ-009 路由表加载
`server/src/llm/brain-routing.ts`：加载 `<worldDir>/config/brain-routing.json`（启动 + 可热更），归一化为 `BrainRoutingConfig`。

**验收 WX-BRAIN-AC-009**：
- 给定合法 `brain-routing.json` → `loadBrainRouting(worldDir)` 返回归一化配置，`tiers`/`taskOverrides`/`npcOverrides`/`budget`/`fallbackChain` 结构与量化默认值正确（`dailyYuanCap` 默认 `5`、`onExceed` 默认 `"degrade"`、`fallbackChain` 默认 `["configured","ollama","deterministic"]`）。
- 缺文件 → 返回「全 deterministic」默认配置（`resolveTier(...)` 对任何 taskType/npc 均解析出 `provider="deterministic"`）。
- 配置文件里若出现明文 `apiKey` 字段 → 加载后被剥离（不出现在返回对象里），且不抛。
- 解析失败 / schema 非法 JSON → 回落 deterministic 默认，不抛。
- 测试 `test/brain-routing.test.ts` 全过。

映射测试：**WX-BRAIN-TEST-009**（`test/brain-routing.test.ts`）

### WX-BRAIN-REQ-010 provider 适配 + 无状态路由调用
`server/src/llm/brain-router.ts`：按 `(taskType, npcId)` 解析 tier → provider → 构造对应 `LLMConfig`（deepseek / openai-compatible / ollama /v1 / deterministic）→ 复用既有 `LLMClient.call`。**一律无状态**：每次请求独立组 messages，不复用 session。

**验收 WX-BRAIN-AC-010**：
- `resolveProviderConfig(tierSpec)`：
  - `deterministic` → `apiKey=""`（触发既有 offline provider）。
  - `ollama` → `baseURL` 以 `/v1` 结尾、`apiKey=""`（本地无需 key）。
  - `deepseek` → `baseURL="https://api.deepseek.com/v1"`、`apiKey=process.env[keyEnv]`。
  - `openai-compatible` → 用配置 `baseUrl` 原样、`apiKey=process.env[keyEnv]`。
  - 缺 key（`deepseek`/`openai-compatible`）→ 该 provider 不可用，返回 `null`（交由 fallback）。
- `BrainRouter.call({messages, schema, options})` 与 `LLMClient.call` **同签名**（drop-in），调用方零改动即可切换。
- **无状态断言**：连续两次 `call` 传入的 `messages` 数组不共享引用、第二次不含第一次的历史（router 不缓存/累积 messages）。
- 路由到 `deterministic` 时**零网络**（离线 fetch 桩计数为 0），返回既有 offline 结构化数据。
- 测试 `test/brain-router.test.ts` 全过。移植文件头含 AI Town MIT 出处注释。

映射测试：**WX-BRAIN-TEST-010**（`test/brain-router.test.ts`）

### WX-BRAIN-REQ-011 预算守卫 + fallbackChain 逐级降
`brain-router.ts`：调用前读当日 `llm_call_logs` 花费（`getDailyCost`）；超 `budget.dailyYuanCap` → 跳过配置 tier，从 `fallbackChain` 下一级起选 provider 并记一条降级事件；任何 provider 失败/不可用 → 继续沿链降，最终必达 `deterministic`（永不抛）。

**验收 WX-BRAIN-AC-011**：
- 未超预算 + tier 有可用 key → 用配置 provider。
- 花费 ≥ `dailyYuanCap` 且 `onExceed="degrade"` → **不用**配置 provider，选 `fallbackChain` 中第一个可用 provider（无 key 的 deepseek/openai 被跳过），最终 deterministic 一定可用。
- 降级发生时产生一条可观测记录（`BrainRouter` 返回 `routing.degraded=true` 且 `routing.reason` 含原因；或 emit 事件——测试断言其一）。
- fallbackChain 全不可用（例如只有 deepseek 无 key + ollama 不可达）→ 落 `deterministic`，返回离线结果，`fetchCalls=0`，不抛。
- 预算判定为纯读（不写 `llm_call_logs`）；`deterministic` 调用 cost=0 不推高花费。
- 测试 `test/brain-budget.test.ts` 全过。

映射测试：**WX-BRAIN-TEST-011**（`test/brain-budget.test.ts`）

### WX-BRAIN-REQ-012 热切换 god 端点
`server/src/api/routes/god.ts` 增 `GET/POST /api/god/brain-routing`。`POST` 校验 schema→写回 `<worldDir>/config/brain-routing.json`→令下次路由生效；`GET` 返回当前配置**脱敏**版（不回显任何 key/keyEnv 的值，只回显 keyEnv 名字）。

**验收 WX-BRAIN-AC-012**：
- `POST` 合法 body → `200 {ok:true}`，配置文件被写入，后续 `loadBrainRouting` 读到新值。
- `POST` 非法 body（schema 不过）→ `400`，配置文件**不被改动**。
- `GET` → 返回当前配置，且响应体中**不含**任何环境变量的 key 明文（断言即使设置了 `process.env[keyEnv]` 也不出现在响应里）。
- 写回文件里不含明文 `apiKey`（只留 `keyEnv` 引用）。
- 测试 `test/brain-routing-endpoint.test.ts` 全过。

映射测试：**WX-BRAIN-TEST-012**（`test/brain-routing-endpoint.test.ts`）

### WX-BRAIN-REQ-013 记忆隔离加固（对话按说话人分次 + memory_eval ID 回填校验）
方案 §3 两道墙落地：
- **对话台词按说话人分次**：`PromptBuilder.buildDialogueTurnMessagesForSpeaker(...)` 只注入**当前说话人**检索的记忆 + hearsay + 双方共享的对话历史，**不含**对方的私有记忆检索结果。`DialogueGenerator.generateNextTurn` 在隔离开关下走此路径。
- **memory_eval 回填校验**：纯函数 `verifyMemoryEvalBatch(inputIds, evaluations)`：评估结果的 `memoryId` 必须都属于输入 ID 集合且无越界/无重复关键错配；校验失败 → 返回 `{ ok:false }`，调用方（新增纯函数编排 `runMemoryEvalWithVerification`）作废该批、重试 1 次，再失败降级默认分（不改动记忆）。

**验收 WX-BRAIN-AC-013**：
- `buildDialogueTurnMessagesForSpeaker({ speakerId, speakerMemories, sharedTranscript, ... })`：当 `speakerId=A` 时，产出的 prompt 文本**包含** A 的记忆标记、**不包含** B 的私有记忆标记；`speakerId=B` 对称。对话历史（transcript）两次调用都在（合法共享）。
- `verifyMemoryEvalBatch`：
  - 输入 ID = `{m1,m2}`，评估全属该集合 → `ok:true`。
  - 评估含集合外 ID（张冠李戴）→ `ok:false`。
  - 评估重复/越界 → `ok:false`。
- `runMemoryEvalWithVerification(pending, evalFn)`（纯编排，注入 `evalFn`）：首批校验失败 → 重试 1 次；第二批仍失败 → 返回**空评估**（降级默认分，不改记忆），全程不抛。
- **离线确定性**：新增 taskType（若有）在 `buildOfflineStructuredData` 有确定性分支；隔离开关**默认关**时，既有 `dialogue_turn` 路径与 `baseline.json` 逐字节一致。
- 测试 `test/brain-memory-isolation.test.ts` 全过。

映射测试：**WX-BRAIN-TEST-013**（`test/brain-memory-isolation.test.ts`）

### WX-BRAIN-REQ-014 蓝箱子隔离验收（确定性路径，进 CI）
`test/brain-sandbox-isolation.test.ts`：god/whisper 给一个 NPC 注入唯一事实 → 采访其余 NPC（读其记忆库 / sandbox 检索）断言不知道 → 安排该 NPC 与另一 NPC 走**确定性对话** finalize → 断言知情方记忆库存在带溯源（源=注入方、代际标记）的 hearsay 记录。

**验收 WX-BRAIN-AC-014**：
- whisper 注入唯一事实 X 到 `npc_A`（`importance` 高、含唯一标记串）。
- 采访其余 NPC：对每个非 `npc_A` 的 NPC，其记忆库检索（`retrieveMemories` / `getMemoriesByCharacter`）**不含**标记串 X（未对话不知道）。
- 安排 `npc_A` 与 `npc_B` 对话并 finalize（确定性路径，`hearsayGenerated` 显式带溯源写入）→ `npc_B` 记忆库出现一条 `type="hearsay"`、`relatedCharacters` 含 `npc_A`、`tags` 含代际标记（如 `hearsay:gen1`）的记录，且**其他未参与 NPC 仍不含** X。
- 全程 `fetchCalls=0`（离线确定性）、不抛。
- **依赖说明**：若离线确定性八卦兜底尚未接线导致对话后不产生 hearsay，则本测试的「对话后获知」部分改为**直接经 finalize 的 `hearsayGenerated` 溯源写入**断言（whisper→对话→显式溯源 hearsay），仍完整验证「溯源存在 + 未参与者不知道」；确定性八卦自动兜底属活小镇第二步。
- 测试 `test/brain-sandbox-isolation.test.ts` 全过。

映射测试：**WX-BRAIN-TEST-014**（`test/brain-sandbox-isolation.test.ts`）

### WX-BRAIN-REQ-015 大脑在线接线收口（修复"双大脑未收敛"导致的在线台词回归）
**背景（真机复现）**：round-4 收口后跑在线酒吧之夜，DeepSeek 调用（`dialogue_turn`/`reactive_decision` 等 task_type）全部成功，但 `events` 表里大脑自主对话（`runAutonomousConversation`）产出的 `dialogue` 事件仍是离线占位台词（"说来也巧，我也这么想"）。根因：`simulation-engine.ts` 调用 `stepAiBrain` 时从未传入 `decideDeps`/`conversationTurnGenerator`/`reflectionClient`/`dailyPlanClient`——大脑自身的决策/对话/反思/日计划因此**永远**走各自的离线确定性兜底，不管服务端整体是否在线。之前偶尔可见的真实台词，来自另一套并行的上游 `DecisionMaker`/`DialogueGenerator` 系统（在 `SimulationEngine` 构造时就已真接线），二者独立运作、互不知情——即活小镇早期研究笔记里的"双大脑未收敛"。

新增 `server/src/simulation/brain-online-deps.ts`：四个工厂函数 `buildDecideDeps` / `buildConversationTurnGenerator` / `buildReflectionClient` / `buildDailyPlanClient`，均以 `isBrainOnline(llmClient)`（复用 `llmClient.getConfig()` + 既有 `isOfflineLLM`）为门：离线 → 返回 `undefined`（与本修复前完全不传字段等价，逐字节不变）；在线 → 返回真实适配器，各自把请求路由到 `llmClient.call()`（新增 task_type：`brain_conversation_turn`），失败/空结果由各自调用方既有的离线占位/回退路径吸收（从不抛出破坏 tick）。`LLMClient` 新增只读 `getConfig()` 存取器（暴露已解析的 config，避免各处重复解析 env）。`simulation-engine.ts` 在 `stepAiBrain` 调用点接入这四个工厂。

**验收 WX-BRAIN-AC-015**：
- 离线（`WX_OFFLINE=1` 或无 key）：四个工厂全部返回 `undefined`；全量 `npm run verify` 逐字节基线不变、既有测试 0 破坏。
- 在线（有 key、`WX_OFFLINE` 未设置）：`buildConversationTurnGenerator` 返回的函数把 `AssembledPrompt.messages` 原样转给 `llmClient.call`（`taskType="brain_conversation_turn"`），返回值即模型产出的 `content`（非离线占位文本）；`buildReflectionClient`/`buildDailyPlanClient` 同理返回解析后的结构化结果。
- 测试 `test/brain-online-deps.test.ts` 全过（离线门控 + 在线接线两组，含"输出不含离线占位串"的显式反向断言）。

映射测试：**WX-BRAIN-TEST-015**（`test/brain-online-deps.test.ts`）

---

## 允许修改路径
- `server/src/llm/**`（新增 `brain-routing.ts` / `brain-router.ts`；`prompt-builder.ts` 新增方法，不改既有方法签名）
- `server/src/simulation/dialogue-generator.ts`（隔离开关下新增按说话人分次路径，默认关）
- `server/src/api/routes/god.ts`（新增 brain-routing 端点）
- `server/src/types/**`（新增路由类型）
- `test/**`（新增测试）
- `spec/**`（本文件）

## 禁止修改路径（其他代理在改 / 红线）
- `server/src/simulation/simulation-engine.ts`（memory_eval 编排以**纯函数**提供，供其未来接线，不在本期改引擎）
- `server/src/agent-brain/planning/**`（不存在，不建）
- `client/src/**`
- `harness/requirement-traceability.json`（待加条目写进汇报，不直接改）
