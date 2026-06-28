// server/src/services/quest-seed.ts — Phase 7 任务播种（WX-QUEST-REQ-002）。
// 世界加载时对每个 NPC 由记忆确定性派生任务并 INSERT OR IGNORE 写库（幂等、重启恢复）。
// 依赖注入 getMemories / resolveName 以便离线单测。

import { deriveQuestsFromMemories } from "../core/quests.js";
import { insertQuestIfAbsent } from "../store/quest-store.js";
import type { MemoryEntry } from "../types/character.js";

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
