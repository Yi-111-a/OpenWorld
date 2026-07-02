# spec/014 — Phase 14：自由智能体大脑（Free Agent Brain）

- 状态：approved（规划）→ 实现中
- 关联：ADR-0014、`tasks/phase-14.yaml`、`harness/requirement-traceability.json`
- 前置：Phase 0–13 已 verified（移动 / 多图 / 经济 / 需求 / 地图 / 大世界 / 任务 / 声望 / 自主 / 战斗 / 生成管线）
- 红线：`WX-SEC-REQ-001`——LLM 永不直接改权威状态；大脑只输出**意图（AgentIntent）**，
  状态变化必须经**桥接层 → 既有命令/服务 → 校验 → 单事务 → 领域事件**。
- 出处：自由智能体行为模型（自由游走 / 自主多轮对话 / importance embedding 记忆 / 反思）
  移植自 a16z AI Town（MIT）。只移植"大脑"（prompt / 生命周期时序 / 打分数学），
  **不移植** Convex 引擎与 PixiJS 前端。见 ADR-0014、SA-1/SA-2 侦察报告。

## 0. 背景与目标

WorldX 现有的 NPC 决策是 **固定行动菜单**（`reactive_decision` → `interact_object` /
`world_action` / `talk_to` / `move_to` / `idle`）。NPC 不能自由地"选一个目的地游走"、
不能自主发起并推进多轮对话、记忆检索仅关键词。Phase 14 把 a16z AI Town 的"自由智能体大脑"
移植进 WorldX 现有的 tick 模拟引擎，让 NPC 拥有：**自由行动决策 + 自主对话生命周期 +
embedding 记忆与反思**，通过一个 **意图→命令桥接层** 复用 WorldX 现有全部系统。

### 架构锁定：并存（co-existence），非全面替换

**架构决策已锁定为"并存"**（用户裁定，不再回问）：
- **大脑负责**：自由游走（`move_to` 坐标/角色）、自主对话（发起/推进/结束）。
- **既有确定性 step 保留**：`needs`（Phase 9 `stepAiNeeds`）、`combat`（Phase 10 `stepAiCombat`）、
  `quest` 判定、经济结算规则**逻辑一行不改**，继续走各自既有确定性路径。
- 大脑把 任务/买卖/背包/用物 作为**可调用工具**（经桥接层调既有 `resolveBuy` /
  `acceptQuest` / `completeQuest` / needs 用物路径），**不重写任何既有规则**。

**核心出口**：`WX_AGENT_BRAIN` 开启时，非被控 NPC 能自主选目的地游走、自主发起并推进一段多轮对话、
对话结束写双方记忆；`WX_AGENT_BRAIN` 关闭（默认）时，内置基线世界跑 tick 与既有 `baseline.json`
**逐字节一致**、既有全部测试不改不破；离线 `npm run verify` 无 key 无外网全绿。

**非目标（不在本期）**：移植 Convex/PixiJS；替换 needs/combat/quest 的既有确定性 step；
真实 embedding 进入 CI 字节断言；跨图自主旅行；重写既有 store/service/route 逻辑。

## 1. 意图契约：AgentIntent（大脑↔桥接唯一接口）

定稿于 `server/src/agent-brain/intent-schema.ts`（Zod discriminated union，SA-3 定稿、Wave 2 共用）。
封闭意图集（`kind` 判别）：

```
AgentIntent =
  | { kind: "move_to", target: {x,y} | { characterId } }
  | { kind: "start_conversation", targetId }
  | { kind: "say", content }
  | { kind: "leave_conversation" }
  | { kind: "use_item", itemName, itemKind? }
  | { kind: "buy", npcId, goodId, qty? }
  | { kind: "accept_quest", questId }
  | { kind: "complete_quest", questId }
  | { kind: "idle", reason }
```

`parseAgentIntent(raw) → AgentIntent | null`：安全解析、永不抛；解析失败即 no-op。

## 2. 自由行动决策（WX-BRAIN-REQ-001）

`server/src/agent-brain/decision/**`：agent 自主选择 `move_to`（坐标或某角色）/
`start_conversation` / `idle`，替代固定菜单。移植 AI Town `agentDoSomething` 决策逻辑
（wander vs. activity vs. invite；`findConversationCandidate` 最近合格同伴 + 每对冷却）与时序常量
（`CONVERSATION_COOLDOWN` / `PLAYER_CONVERSATION_COOLDOWN` / `INVITE_ACCEPT_PROBABILITY=0.8` 等，保留 MIT 出处注释）。
LLM 调用复用现有 `llm-client` + `offline-provider`；**离线返回确定性种子化意图**（不抛、可复现）。
加纯函数确定性兜底：无 LLM / 解析失败 → 确定性 `idle`。

## 3. 自主对话生命周期（WX-BRAIN-REQ-002）

`server/src/agent-brain/conversation/**`：靠近→邀请→走近→多轮→结束写双方记忆。
移植 AI Town conversation FSM（`invited → walkingOver → participating`）与三条 prompt
（`startConversationMessage` / `continueConversationMessage` / `leaveConversationMessage`，逐字保留）。
复用 WorldX 现有 dialogue 事件（`dialogue` 事件类型）与 `memoryManager.addMemory`。
**被控角色不被拉入**自主对话（`listControlledCharacterIds` 排除）。离线降级为确定性占位台词。

## 4. embedding 记忆 + 反思（WX-BRAIN-REQ-003）

`server/src/agent-brain/memory/**`：importance 打分（AI Town 0–9 prompt，兜底默认 5）、
向量检索（overfetch 10× + `relevance+recency+importance` 等权归一化打分，纯数学移植）、
`reflect` 生成高层记忆（≥500 累计 importance 阈值门 + JSON 解析）。
真 embedding 走新 provider（env 门控 `WX_EMBEDDINGS`，镜像现有 image/llm provider 降级写法）；
**离线 / 无 key 降级回 WorldX 现有关键词 + 角色 + 地点检索**（`memoryManager.retrieveMemories`）。
**严禁 embedding 进入确定性快照 / 字节断言**：确定性快照与离线断言中不得含向量结果。
不改既有 `core/memory-manager.ts` 逻辑（可新增只读辅助函数）。

## 5. 意图→命令桥接（WX-BRAIN-REQ-004）

`server/src/agent-brain/bridge/**`：把 AgentIntent 翻译成 WorldX 既有命令/服务，复用既有校验 +
单事务 + 事件，把任务/买卖/背包作为 agent 可调用工具：

| intent | 桥接调用（既有服务，直调、绕开 controlled-only HTTP 门） |
|---|---|
| `move_to` | `executeAction({actionType:"move_to"\|"move_within_main_area",...})` 或 `setCharacterPosition` 前置 `isPixelWalkable` |
| `start_conversation` | 经既有 `createDialogueSession` / `talk_to` 选择路径形成会话 |
| `say` | `DialogueGenerator.generateNextTurn` + `dialogue` 事件 |
| `leave_conversation` | `finishDialogueSession` |
| `use_item` | `resolveItemEffect` + `applyEffect` + needs 用物单事务（`item_used`） |
| `buy` | `resolveBuy` + 经济单事务（`npc_goods_sold` + 声望） |
| `accept_quest` | `acceptQuest(actorId, questId)` |
| `complete_quest` | `completeQuest(actorId, questId)` |
| `idle` | `executeAction({actionType:"idle",...})` |

**桥接层规则**：非法/不可路由意图一律 **no-op**（不改状态、不发事件、不抛，记 debug 日志）。
买卖/任务/用物**复用既有 service**（`resolveBuy`/`acceptQuest`/`completeQuest`/needs 用物），
与手动操作走**同一规则与事件**——**严禁**修改 `quest`/`economy`/`inventory`/`reputation`/`needs`
的既有 store/service/route 逻辑（只能被"调用"；确需只读接口走新增函数、不改既有签名）。

## 6. 模拟集成与门控（WX-BRAIN-REQ-005）

`SimulationEngine.simulateTick` 新增门控 `stepAiBrain(...)`（接线由 SA-8 做，接在
`stepAiCombat` 之后、`reconcileDialogueSessions()` 之前，镜像既有 `stepAiNeeds`/`stepAiCombat`）：
- **门控**：`WX_AGENT_BRAIN` env（或 per-world config），**默认关**。
- **关闭时**：`stepAiBrain` 早返回零动作 → 内置基线世界跑 tick 与既有 `baseline.json` **逐字节一致**，
  既有全部测试不改不破。
- **开启时**：非被控 NPC 的自由游走 / 自主对话走大脑；needs/combat/quest 仍走既有确定性 step（并存）。
- **被控角色隔离**：`stepAiBrain` 自读 `listControlledCharacterIds()` 并排除，绝不改其权威位置。
- **有界 + 重启恢复**：每 tick 动作有界（全局 `≤ maxBrainActionsPerTick`）；自主变化经既有持久层落库、重启恢复。
- try/catch 包裹：大脑失败绝不破坏 tick。

## 7. 客户端不破坏（WX-BRAIN-REQ-006）

Phaser 前端沿用，事件格式向后兼容：大脑产生的事件复用既有 `SimEventType`
（`dialogue` / `movement` / `memory_formed` / `npc_goods_sold` / `item_used` / `quest_*` 等），
不新增破坏性字段；任何新增字段为**附加、可选**，旧客户端忽略仍正常渲染。

## 8. 可降级 / 安全

- 离线（`WX_OFFLINE=1` 或无 key）：决策/对话/记忆全部走确定性降级路径，不抛、不联网、不泄漏 key。
- 大脑引入的任何新 LLM `taskType` 必须在 `buildOfflineStructuredData` 加确定性分支（保证离线字节稳定）。
- LLM/embedding 只产**意图**，永不写权威状态；桥接层仍经命令+规则+事件（`WX-SEC-REQ-001`）。

---

## Requirements

### WX-BRAIN-REQ-001 自由行动决策
`agent-brain/decision/**`：agent 自主选择"移动目的地（坐标或某角色）/ 发起对话 / 待机"，
替代固定菜单；输出 `AgentIntent`。确定性种子化兜底（离线不抛、可复现）。

**验收 WX-BRAIN-AC-001**：
- 给定一个非被控 agent 与感知输入，`decide(...)` 返回一个通过 `AgentIntentSchema` 的 `AgentIntent`，
  `kind ∈ {move_to, start_conversation, idle}`。
- `move_to` 的 `target` 恰为 `{x,y}`（整数）或 `{characterId}` 之一；`x,y` 落在地图边界内（`1..width-2`/`1..height-2`）。
- 存在合格对话候选（同图、未在每对冷却 `PLAYER_CONVERSATION_COOLDOWN` 内、非被控）时可产 `start_conversation`，
  其 `targetId` 为最近合格候选且非自身、非被控。
- **离线确定性**：同一固定种子 + 同一输入连续两次调用 → 逐字段一致（`toEqual`）。
- 无 LLM / LLM 解析失败 → 确定性 `{kind:"idle", reason}`（不抛）。
- 被控角色不作为决策主体（传入被控 id → 返回 `idle` 或被上层跳过，不产移动/对话意图）。
- 测试 `test/brain-decision.test.ts` 全过。
- 移植文件头含 AI Town MIT 出处注释。

映射测试：**WX-BRAIN-TEST-001**（`test/brain-decision.test.ts`）

### WX-BRAIN-REQ-002 自主对话生命周期
`agent-brain/conversation/**`：靠近→邀请→走近→多轮→结束写双方记忆（移植 AI Town conversation 流程与 prompt）。

**验收 WX-BRAIN-AC-002**：
- 状态机推进：`invited → walkingOver → participating → (leave)`，每步转移由纯函数决定、确定性。
- 一段自主对话产生 **≥2 轮** 且 **≤8 轮**（AI Town `MAX_CONVERSATION_MESSAGES`）后结束。
- 对话结束时**双方各写一条记忆**（经 `memoryManager.addMemory`，`type` 为对话类，`relatedCharacters` 含对方）。
- **被控角色不被拉入**：候选/参与集排除 `listControlledCharacterIds()` 的 id（断言被控 id 从不成为参与者）。
- 离线降级：无 LLM 时每轮台词为确定性占位、对话仍能在 ≤8 轮内正常结束并落双方记忆。
- 三条 prompt（start/continue/leave）逐字保留 AI Town 文本（含 MIT 出处注释）。
- 测试 `test/brain-conversation.test.ts` 全过。

映射测试：**WX-BRAIN-TEST-002**（`test/brain-conversation.test.ts`）

### WX-BRAIN-REQ-003 embedding 记忆 + 反思
`agent-brain/memory/**`：importance 打分、向量检索、`reflect` 高层想法；env 门控，离线降级回关键词检索。

**验收 WX-BRAIN-AC-003**：
- importance 打分：LLM 0–9（AI Town prompt）；解析失败兜底默认 **5**（断言非数字输入 → 5）。
- 检索打分为纯数学：`recency = 0.99 ** floor(hoursSince)`，对 `{relevance, importance, recency}`
  各 min-max 归一化到 `[0,1]` 后等权求和，降序取 topK（给定固定候选集断言排序与 topK 结果确定）。
- **门控开（`WX_EMBEDDINGS=1` + 有 key）**：走 embedding provider 向量检索路径。
- **门控关 / 离线 / 无 key**：降级回 WorldX 既有 `memoryManager.retrieveMemories`（关键词+角色+地点），
  且**降级路径结果不含任何向量/embedding 字段**；同输入两次调用逐字段一致。
- `reflect` 为纯函数：累计 importance `≤500` → 不反思（返回空/false）；`>500` → 产 `[{insight, statementIds}]`
  且 `statementIds` 均指向输入陈述下标（越界 id 被剔除）。
- **embedding 不进确定性快照/字节断言**：断言离线快照与基线不含向量数值。
- 不改 `core/memory-manager.ts` 既有逻辑（仅新增只读辅助）。
- 测试 `test/brain-memory.test.ts` 全过。

映射测试：**WX-BRAIN-TEST-003**（`test/brain-memory.test.ts`）

### WX-BRAIN-REQ-004 意图→命令桥接
`agent-brain/bridge/**`：把大脑意图翻译成现有命令端点/服务，非法意图被拒（无状态变化、无事件）；
任务/买卖/背包作为可调用工具接入。守 `WX-SEC-REQ-001`。

**验收 WX-BRAIN-AC-004**：
- 合法矩阵（每个 `kind` 至少一例）产生**正确的既有事件类型**：
  `buy → npc_goods_sold`、`use_item → item_used`、`accept_quest → quest_accepted`、
  `complete_quest → quest_completed`、`say → dialogue`；且状态变化与手动命令一致。
- 桥接**复用既有 service**（`resolveBuy`/`acceptQuest`/`completeQuest`/needs 用物），
  **不另写规则**（断言：绕过 `resolveBuy` 的直接 setGold 不存在；事件与手动路径逐字段同构）。
- **非法矩阵零变化**：非法意图（未知 npcId/goodId、跨图、库存/金币不足、未提供任务、
  解析失败、被控角色发意图）→ **无状态变化、无事件、不抛**（前后 gold/inventory/事件计数逐字段相等）。
- 桥接不修改 `quest`/`economy`/`inventory`/`reputation`/`needs` 既有 store/service/route 逻辑
  （git diff 断言这些既有文件逻辑未变）。
- 测试 `test/brain-bridge.test.ts` 全过。

映射测试：**WX-BRAIN-TEST-004**（`test/brain-bridge.test.ts`）

### WX-BRAIN-REQ-005 模拟集成与门控
`simulateTick` 接入 `stepAiBrain` + `WX_AGENT_BRAIN` 门控（默认关）；关→基线逐字节不变、被控隔离、重启恢复；开→自由行为生效。

**验收 WX-BRAIN-AC-005**：
- **门控默认关**：`WX_AGENT_BRAIN` 未设或非 `"1"` 时，`stepAiBrain` 零动作；内置基线世界 N 个 tick →
  事件序列与角色快照与既有 `evidence/phase-0/baseline/baseline.json` **逐字段一致**（逐字节基线不破）。
- 既有 `baseline` / `offline-deterministic` / `sim-control-coexist` / `needs-ai-sim` 测试不改不破。
- **门控开**：`WX_AGENT_BRAIN=1` 时，跑若干 tick 后非被控 NPC 产生**自由游走**（位置变化）与
  **自主对话**（`dialogue` 事件），且 needs/combat 仍走既有 step（并存，断言既有 `autonomy`/`combat` 行为仍在）。
- **被控隔离**：被控角色的权威位置/参与不被 `stepAiBrain` 改动（与 `sim-control-coexist` 一致）。
- **有界**：每 tick 大脑动作数 `≤ maxBrainActionsPerTick`。
- **重启恢复**：门控开产生的自主变化落库，重启后状态一致。
- 测试 `test/brain-sim.test.ts` 全过（关-基线一致 / 开-自由行为产生 / 被控排除）。

映射测试：**WX-BRAIN-TEST-005**（`test/brain-sim.test.ts`）

### WX-BRAIN-REQ-006 客户端不破坏（事件向后兼容）
Phaser 前端沿用；大脑事件复用既有 `SimEventType`，新增字段为附加、可选；旧客户端仍正常渲染。

**验收 WX-BRAIN-AC-006**：
- 大脑产生的所有事件 `type` 均属现有 `SimEventType` union（无新增破坏性事件类型）；
  测试断言大脑步产出的事件 `type` 集合 ⊆ 现有 union。
- 大脑不引入必填新字段；`SimulationEvent` 形状对旧客户端保持向后兼容（新增字段可选，缺省不影响解析）。
- 既有客户端 e2e / 渲染相关测试（若有）不破。
- 测试 `test/brain-event-compat.test.ts` 全过。

映射测试：**WX-BRAIN-TEST-006**（`test/brain-event-compat.test.ts`）

---

## 红线（编码为可验证需求）

- **R1 — LLM 永不改权威状态**（`WX-SEC-REQ-001`）：大脑只出意图；状态变化经桥接→既有命令→单事务→事件。
  验收：WX-BRAIN-AC-004 非法矩阵零变化 + `sec-audit` 风格断言（大脑输出永不直接写 store）。
- **R2 — 门控默认关 → 基线逐字节不变**：WX-BRAIN-AC-005 基线逐字段一致。
- **R3 — 离线 verify 全绿**：无 key 无外网 `npm run verify` 通过；所有大脑新 `taskType` 有离线确定性分支。
- **R4 — embedding 不进确定性快照/字节断言**：WX-BRAIN-AC-003 降级路径不含向量、快照不含向量数值。
- **R5 — 既有系统逻辑不改**：`quest`/`economy`/`inventory`/`reputation`/`needs`/`combat` 既有
  store/service/route **逻辑一行不改**（只能被桥接层调用）；WX-BRAIN-AC-004 git diff 断言。
- **R6 — 上游版权保留**：移植文件头含 AI Town MIT 出处注释；不删 LICENSE。

---

## 变更记录
- 2026-07-01：新建 spec（Phase 14 自由智能体大脑）。移植 a16z AI Town（MIT）"大脑"（决策/对话/记忆/反思），
  **不移植** Convex/PixiJS；新增 `AgentIntent` 契约 + 意图→命令桥接层复用既有全部系统；
  架构锁定为"并存"（大脑管自由游走/对话，needs/combat/quest 保留既有确定性 step）；
  `WX_AGENT_BRAIN` 默认关 → 基线逐字节不变；embedding env 门控、离线降级、不进 CI 断言；守 `WX-SEC-REQ-001`。详见 ADR-0014。
