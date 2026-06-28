# Phase 7 — 任务/目标（记忆驱动）证据

spec/007、ADR-0007、tasks/phase-7。离线 `npm run verify` 全绿。

## 进度
- **WX-QUEST-REQ-001 记忆驱动任务生成** — verified。`server/src/core/quests.ts` `deriveQuestsFromMemories`（确定性纯函数：importance≥7 + 模板关键词 → fetch/deliver/talk 草案，id 由 `giver|memory|type` 哈希稳定，奖励有界 ≤40）。测试 `test/quest-derive.test.ts`（分类/阈值/缺字段/空集/确定性/奖励有界，9 例）。
- **WX-QUEST-REQ-002 数据模型 + 持久化** — verified。`db.ts` 附加 `quests`/`quest_progress` 表（既有表零改动）；`quest-store.ts` CRUD（insert 幂等、markAccepted/Completed）；`quest-seed.ts` `seedQuests`（确定性派生 + 幂等 + 重启保持）；offered=隐式（接取前无 progress 行）。测试 `test/quest-store.test.ts`（CRUD/隐式 offered/幂等/重启保持，5 例）。

- **WX-QUEST-REQ-003/004/005 接取/完成/非法矩阵** — verified。`quest-service.ts` acceptQuest/completeQuest（命令+规则+单事务发奖🪙/物品+quest_accepted/completed 事件+给予者记忆）；`routes/quests.ts`（/api/quests、/quest/accept、/quest/complete，端点 `getControlledBy` 守门）。测试 `test/quest-flow.test.ts`（真实多图世界+supertest：接取、fetch/talk 完成发奖、重启不二次发奖、未接取/条件未满/非被控/跨图/不存在全拒，11 例）。
- **WX-QUEST-REQ-007 AI 自主接/完成** — verified。`quest-ai.ts` stepAiQuests（AI 经同一 quest-service 接/完成，确定性、有界）。测试 `test/quest-ai.test.ts`（resolveAiQuestPick 确定性 + AI 接取事件 + 条件满足完成发奖 + maxPerTick 有界，4 例）。
- **WX-QUEST-REQ-006 客户端面板** — implemented。`client/.../QuestPanel.tsx`（📜 任务，接取/交付）+ api-client getQuests/acceptQuest/completeQuest；`app-context` 世界加载自动 `seedQuests`；quad NPC 注入 quest-signal 记忆 → 游戏内真出现任务（实测 `npc_q_0_0_1` 见「替牧老汉捎话」offered）。Playwright `e2e/quests.spec.ts`（env 门控，接取流程 + 截图）。

离线 `npm run verify` 全绿（260 测试）。红线：LLM 不裁定任务；接取/完成经命令+规则+单事务+事件；端点被控守门（WX-SEC-REQ-001），AI 走模拟层同一规则。
