// server/src/services/quest-seed.ts — Phase 7 任务播种（WX-QUEST-REQ-002）。
// 世界加载时对每个 NPC 由记忆确定性派生任务并 INSERT OR IGNORE 写库（幂等、重启恢复）。
// 依赖注入 getMemories / resolveName 以便离线单测。

import { deriveQuestsFromMemories, derivePersonalGoalQuest } from "../core/quests.js";
import { insertQuestIfAbsent } from "../store/quest-store.js";
import type { MemoryEntry } from "../types/character.js";
import type { QuestDraft, QuestType } from "../types/quest.js";

export interface SeedQuestsDeps {
  npcs: Array<{ id: string; name?: string }>;
  getMemories: (characterId: string) => MemoryEntry[];
  gameTime: { day: number; tick: number };
  resolveName?: (characterId: string) => string | undefined;
}

/** 对每个 NPC 派生任务并幂等写库。返回写入（含已存在跳过）的任务数。 */
export function seedQuests(deps: SeedQuestsDeps): number {
  let n = 0;
  for (const npc of deps.npcs) {
    const memories = deps.getMemories(npc.id) || [];
    const drafts = deriveQuestsFromMemories(npc, memories, deps.resolveName);
    for (const d of drafts) {
      insertQuestIfAbsent({ ...d, createdDay: deps.gameTime.day, createdTick: deps.gameTime.tick });
      n++;
    }
  }
  return n;
}

/**
 * WX-QUEST-REQ-012 — 对每个有 `personalGoal` 的 NPC 确定性派生恰一条专属支线任务并幂等写库。
 * 无 `personalGoal` 的 NPC → `derivePersonalGoalQuest` 返回 `null`，零动作（向后兼容）。
 * 幂等：`insertQuestIfAbsent` 为 INSERT OR IGNORE 语义，重复调用（重启恢复）不重复插入、
 * 不影响已有 quest_progress。返回本次写入（含已存在跳过）的条数。
 */
export function seedPersonalGoalQuests(
  npcs: Array<{
    id: string;
    name?: string;
    personalGoal?: { text: string; type: QuestType; itemName?: string; targetId?: string } | null;
  }>,
  gameTime: { day: number; tick: number },
): number {
  let n = 0;
  for (const npc of npcs) {
    const draft = derivePersonalGoalQuest(npc);
    if (!draft) continue;
    insertQuestIfAbsent({ ...draft, createdDay: gameTime.day, createdTick: gameTime.tick });
    n++;
  }
  return n;
}

/**
 * WX-STORY-REQ-003 — 把造世界时生成的主线任务大纲（`config/quests.json`，
 * `loadMainQuestChain()` 的产物）幂等播种进 `quests` 表。`chain` 为 `null`/空数组时
 * 是纯空操作（旧世界/手写 fixture 没有 `config/quests.json` 是完全正常情况，不做任何事）。
 * 逐条 `insertQuestIfAbsent`（INSERT OR IGNORE 语义），故重复调用（重启恢复）不会
 * 重复插入、不影响已产生的 quest_progress。返回本次写入（含已存在跳过）的条数。
 */
export function seedMainQuestChain(
  chain: QuestDraft[] | null,
  gameTime: { day: number; tick: number },
): number {
  if (!chain || chain.length === 0) return 0;
  let n = 0;
  for (const stage of chain) {
    insertQuestIfAbsent({ ...stage, createdDay: gameTime.day, createdTick: gameTime.tick });
    n++;
  }
  return n;
}
