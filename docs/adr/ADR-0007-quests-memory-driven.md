# ADR-0007 — 任务系统：记忆驱动、确定性、命令+规则+事件（Phase 7）

- 状态：Accepted
- 相关：Phase 7；spec/007；ADR-0001（Harness）、ADR-0004（经济）、ADR-0005（需求）。
- 触发：路线图 Phase 7——把记忆 + 经济 + 数值串成"有目标可玩"的循环（NPC 委托：送物/捎话/打听/采买）。

## 背景（复用既有系统）
- **记忆**：`memory-manager.addMemory` / `retrieveMemories`，表 `memories`（含 `importance` 1–10、`tags`、`content`、`related_*`）。
- **经济**：`economy-store.setGold` / `addInventoryItem`，纯规则 `resolveBuy/Sell`，单事务 + `appendEvent`。
- **事件**：`event-store.appendEvent`，`SimulationEvent { id, gameDay, gameTick, type, actorId, targetId, data, tags }`。
- **持久化**：`db.ts` SCHEMA_SQL + `runMigrations`；世界加载 `app-context.rebuildRuntime` → `seedEconomy`（`INSERT OR IGNORE`，重启恢复）。
- **被控约束**：动作端点用 `getControlledBy(id)` 守门（仅被控角色可发起权威动作，`WX-SEC-REQ-001`）。

## 决策
**把任务做成"记忆派生草案 + 命令/规则/事件 + 附加表"，全程确定性、可重启恢复，镜像经济系统的工程形态：**
1. **生成（确定性、记忆驱动）**：纯函数 `deriveQuestsFromMemories(npc, memories)` 按确定性模板（关键词 + importance 阈值）把记忆映射成 `QuestDraft`。
   不依赖 LLM（离线可复现）；LLM 仅后续可选润色文案、永不碰真值/奖励。任务 `id` 由 `giverId|memoryId|type` 哈希派生（稳定、幂等播种）。
2. **数据/持久化**：附加 `quests` + `quest_progress` 表（既有表零改动）。`seedQuests` 在世界加载时 `INSERT OR IGNORE` 播种（确定性、重启恢复）。`quest-store.ts` 做 CRUD。
3. **接取/完成（命令 + 纯规则 + 单事务 + 事件）**：`resolveAcceptQuest` / `resolveCompleteQuest` 纯函数校验（被控、receiver、状态机、同图、完成条件），
   端点单事务改 `quest_progress` + 发奖（`setGold` + `addInventoryItem`）+ `appendEvent('quest_accepted'|'quest_completed')` + 给 giver `addMemory`。完成条件由既有状态判定（背包含物 / 贴近目标 / 已对话）。
4. **客户端**：`GET /api/quests` + `QuestPanel`（列表/接取/交付），复用既有面板与接管交互。

## 备选（否决 / 推迟）
- **LLM 直接生成并裁定任务**：违反 `WX-SEC-REQ-001`（LLM 不得改权威状态）且不可离线复现。否决——LLM 仅可选润色文案。
- **任务存进 world.json / 记忆里**：状态机 + 进度需要事务与查询，附加表更清晰、可索引、可重启恢复。否决。
- **复杂任务链 / 分支 / 计时失败**：MVP 先单步三类（fetch/deliver/talk）；任务链、声望联动留 Phase 8+。推迟。
- **AI 角色也接任务**：MVP 限被控角色接取/完成（与跨图 MVP 一致）；AI 自主接任务留 Phase 9。推迟。

## 红线
- LLM 永不直接改权威状态；任务生成确定性、离线可复现；接取/完成经 `resolve*` + 单事务 + 事件。
- 既有表与 Phase 0–6 行为零改动零放宽；新增表为附加；单/多图均适用。
- 重启后任务与进度一致、不可二次发奖；非法/越界全部被拒、状态不变。
- `npm run verify` 离线全绿；Playwright env 门控不进 CI。

## 后果
- 正面：玩家有可接取/完成/获奖的目标循环；任务由记忆涌现、贴合世界；工程形态与经济一致、易测易扩。
- 代价：完成条件判定依赖既有状态查询（背包/邻近/对话事件）——MVP 条件保持简单可判定。
- 后续：Phase 8 声望（完成/失败写入 NPC 记忆影响态度/价格）、Phase 9 AI 自主接任务、多步任务链、计时与失败。
