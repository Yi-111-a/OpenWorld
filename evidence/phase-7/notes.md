# Phase 7 — 任务/目标（记忆驱动）证据

spec/007、ADR-0007、tasks/phase-7。离线 `npm run verify` 全绿。

## 进度
- **WX-QUEST-REQ-001 记忆驱动任务生成** — verified。`server/src/core/quests.ts` `deriveQuestsFromMemories`（确定性纯函数：importance≥7 + 模板关键词 → fetch/deliver/talk 草案，id 由 `giver|memory|type` 哈希稳定，奖励有界 ≤40）。测试 `test/quest-derive.test.ts`（分类/阈值/缺字段/空集/确定性/奖励有界，9 例）。
- **WX-QUEST-REQ-002 数据模型 + 持久化** — verified。`db.ts` 附加 `quests`/`quest_progress` 表（既有表零改动）；`quest-store.ts` CRUD（insert 幂等、markAccepted/Completed）；`quest-seed.ts` `seedQuests`（确定性派生 + 幂等 + 重启保持）；offered=隐式（接取前无 progress 行）。测试 `test/quest-store.test.ts`（CRUD/隐式 offered/幂等/重启保持，5 例）。

## 待续（同 spec/007）
- REQ-003 接取端点 + REQ-004 完成发奖端点（resolveAcceptQuest/resolveCompleteQuest 已在 quests.ts 写就）
- REQ-005 非法矩阵、REQ-007 AI 自主接/完成（resolveAiQuestPick 已写就）、REQ-006 客户端面板 + Playwright

红线：LLM 不裁定任务；接取/完成经命令+规则+单事务+事件；端点被控守门（WX-SEC-REQ-001），AI 走模拟层同一规则；离线 verify 全绿。
