# ADR-0014 — 自由智能体大脑（Free Agent Brain：抄大脑不抄基建 + 意图→命令桥接 + 并存门控）

- 状态：Accepted
- 日期：2026-07-01
- 关联：spec/014、`tasks/phase-14.yaml`、ADR-0002（附身/控制）、ADR-0007（任务/记忆）、
  ADR-0009（需求驱动自主）、ADR-0010（战斗）、`WX-SEC-REQ-001`
- 侦察依据：SA-1（AI Town 大脑可移植清单）、SA-2（WorldX 集成面地图）

## 背景

WorldX 的 NPC 决策是**固定行动菜单**（`reactive_decision`：interact_object / world_action /
talk_to / move_to / idle）。NPC 无法自由选目的地游走、无法自主发起并推进多轮对话、
记忆检索仅关键词。a16z AI Town（MIT, TypeScript）恰好把"自由游走 + 自主对话 + embedding 记忆 +
反思"做得鲜活，且其架构与 `WX-SEC-REQ-001` 天然契合（LLM 只提 input，确定性 handler 才改状态）。

**挑战**：AI Town 深度耦合 **Convex 引擎**（`ctx.db` / `ctx.scheduler` / `ctx.vectorSearch` /
input 路由）与 **PixiJS 前端**，二者与 WorldX（自研 tick 引擎 + Express + SQLite + Phaser）冲突。
直接搬会引入两套引擎，破坏既有一切。

## 决策

### D1：抄"大脑"，不抄"基建"（依据 SA-1）

SA-1 侦察确认：AI Town 的"智能"（prompt / 生命周期时序 / 记忆打分数学 / 反思）约 80% 是
**纯 TS + prompt**，剥掉 `ctx.db`/`ctx.scheduler` 即可复用；Convex 耦合几乎全在薄薄的数据取用壳
（`queryPromptData` / `loadConversation` / `searchMemories` 向量调用 / `insertMemory`）。

因此**只移植大脑**：
- 决策逻辑（`agentDoSomething` / `findConversationCandidate` / 时序常量）——纯逻辑，逐字移植。
- 对话 FSM（`invited → walkingOver → participating` + 三条 prompt）——逐字移植 prompt。
- 记忆打分数学（`rankAndTouchMemories`：`0.99**hours` recency + 三信号 min-max 等权和）——纯数学，逐字移植。
- importance / 反思 prompt + JSON 解析 + ≥500 阈值门——逐字移植。

**不移植**：Convex 引擎、input 路由、`game.ts`/`world.ts`/`movement.ts` 世界模型、PixiJS。
WorldX 已有权威世界 + 移动 + tick，只借"决策"，不借"世界"。

### D2：新增"意图→命令"桥接层（守 `WX-SEC-REQ-001`）

大脑只输出 **AgentIntent**（`server/src/agent-brain/intent-schema.ts`，Zod discriminated union）。
桥接层把意图翻译成 WorldX **既有命令/服务**并校验后落库。这既是"复用你所有系统"的关键，
也是守红线的关键——LLM 永不直接改状态，与 AI Town 自身"LLM 只提 input、handler 才改状态"同构。

依据 SA-2：桥接层**直调既有 service**（`resolveBuy` / `acceptQuest` / `completeQuest` / needs 用物 /
`executeAction` / dialogue 会话），**绕开** controlled-only 的 HTTP 端点（那些硬门 `getControlledBy`
→ 409）。既有 service 是**actor-agnostic**（quest-service 注释明示），正是为让可信 sim 层与
controlled-only 端点共享同一规则。非法/不可路由意图一律 **no-op**（无状态变化、无事件、不抛）。

### D3：并存（co-existence），非全面替换 —— 用户锁定

架构由用户锁定为"并存"：
- **大脑管**：自由游走 + 自主对话。
- **既有确定性 step 保留**：`stepAiNeeds`（Phase 9）、`stepAiCombat`（Phase 10）、quest 判定、经济结算
  **逻辑一行不改**，继续走既有确定性路径。
- 任务/买卖/背包作为大脑**可调用工具**（经桥接调既有 service），不重写任何既有规则。

不采用"大脑全面替换 reactive_decision"：并存风险最小、既有确定性能力零回归、离线可验证。

### D4：门控接入 tick，默认关 → 基线逐字节不变（依据 SA-2）

依据 SA-2 建议：`stepAiBrain(...)` 接在 `simulateTick` 的 `stepAiCombat` 之后、
`reconcileDialogueSessions()` 之前（镜像既有 `stepAiNeeds`/`stepAiCombat`：自读
`listControlledCharacterIds()`、开自己的事务、自 append 事件、try/catch 隔离、不并入 tick 批）。
门控 `WX_AGENT_BRAIN`（默认关）：关闭时早返回零动作 → 内置基线世界与既有 `baseline.json` 逐字节一致，
既有全部测试不改不破。开启时非被控 NPC 自由行为生效，被控角色隔离，动作有界，重启恢复。

### D5：embedding env 门控 + 离线降级（不进 CI 断言）

真 embedding 走新 provider（`WX_EMBEDDINGS` 门控，镜像既有 image/llm provider 降级写法）；
离线 / 无 key 降级回 WorldX 既有 `memoryManager.retrieveMemories`（关键词+角色+地点）。
**embedding 严禁进入确定性快照 / 字节断言**——离线主线必须无向量、可复现。

## 红线遵循

- **LLM 不改权威状态**：大脑只出意图；桥接经既有命令+规则+单事务+事件（`WX-SEC-REQ-001`）。
- **门控默认关 → 基线逐字节不变**：`stepAiBrain` 关闭零动作，`baseline.json` 逐字段一致。
- **既有系统零改动**：`quest`/`economy`/`inventory`/`reputation`/`needs`/`combat` 既有 store/service/route
  逻辑一行不改，只被桥接层调用（确需只读接口走新增函数、不改既有签名）。
- **embedding 不进确定性主线**：离线降级回关键词检索，快照/字节断言无向量。
- **离线可验证**：无 key 无外网 `npm run verify` 全绿；大脑新 `taskType` 均有离线确定性分支。
- **上游版权**：移植文件头含 AI Town MIT 出处注释；不删 LICENSE。

## 替代方案

1. **整体移植 AI Town（含 Convex + PixiJS）**：保真度最高，但引入两套引擎/前端，破坏 WorldX 既有一切、
   与 tick/Phaser/SQLite 全面冲突、离线不可控。→ **否决**（SA-1 明确 Convex 世界模型为 LOW 可移植性）。
2. **大脑全面替换既有 `reactive_decision`**：最"纯粹"，但砍掉既有确定性 needs/combat/quest step，
   风险巨大、既有基线与测试全需重写、离线确定性难保。→ **否决**（用户锁定"并存"）。
3. **大脑直接调 HTTP 命令端点**：复用最省事，但端点硬门 controlled-only（409），
   AI 角色无法经其行动。→ **否决**，改为桥接**直调 actor-agnostic 既有 service**（SA-2 明示）。
4. **让觅食/买卖也进大脑意图（弃用既有 `stepAiNeeds`）**：统一好看，但重复既有确定性规则、
   徒增回归面且 needs 已在 Phase 9 确定性达成。→ 保留既有 step，大脑仅把买卖/用物作为**可选工具**。
5. **embedding 进入确定性快照**：检索更强，但破坏离线字节复现、把向量带进 CI 断言（触红线）。→ **否决**，env 门控 + 离线降级。

## 后果

- 新增独立命名空间 `server/src/agent-brain/`（decision / conversation / memory / bridge / intent-schema）
  + 新 embedding provider（门控）；`simulation-engine.ts` 增一处门控接线（`stepAiBrain`）。
- 既有 store/service/route 逻辑零改动；门控关时基线逐字节不变。
- Wave 2 四个实现子代理按路径归属表并行（decision/conversation/memory/bridge 各独占子目录），
  共用 `intent-schema.ts` 契约，无写冲突。
- 未来：大脑管的自由行为可逐步接管更多既有 step（若并存稳定）；真 embedding + 反思在 env 门控下做演示；
  跨图自主旅行、情绪/社交驱动日程为后续增强（本期不做）。
