// server/src/services/quest-ai.ts — Phase 7 AI 自主接取/完成任务（WX-QUEST-REQ-007）。
// 模拟层（服务端内部可信）：AI 经**同一** quest-service（命令+规则+事件）接取/完成，无需 controlledBy、LLM 不参与裁定。
// 确定性、有界：每 tick 每个 AI 至多一动作，且全局 ≤ maxPerTick。

import { appContext } from "./app-context.js";
import * as questStore from "../store/quest-store.js";
import { acceptQuest, completeQuest } from "./quest-service.js";
import { resolveAiQuestPick } from "../core/quests.js";

function aiMap(id: string): string | null {
  try {
    return appContext.characterManager.getState(id).mapId ?? null;
  } catch {
    return null;
  }
}

/**
 * 让 AI 角色（非被控）确定性地接取/完成任务。每个 AI 每 tick 至多一动作：
 * 优先完成"已接取且条件已满足"的任务（completeQuest 内部判定条件，未满足则跳过），否则接取一个同图 offered 任务。
 * @param aiIds 非被控角色 id（确定性顺序由调用方保证，例如已排序）
 * @param maxPerTick 全局动作上限（有界）
 */
export function stepAiQuests(aiIds: string[], maxPerTick = 4): { accepted: string[]; completed: string[] } {
  const accepted: string[] = [];
  const completed: string[] = [];
  let budget = Math.max(0, Math.floor(maxPerTick));
  const all = questStore.listAllQuests();

  for (const ai of [...aiIds].sort((a, b) => a.localeCompare(b))) {
    if (budget <= 0) break;

    // 1) 尝试完成一个已接取的任务（条件由 completeQuest 内部判定）。
    let acted = false;
    for (const q of all) {
      const p = questStore.getProgress(q.id, ai);
      if (p?.status === "accepted") {
        const r = completeQuest(ai, q.id);
        if (r.ok) {
          completed.push(q.id);
          acted = true;
          break; // 每 AI 每 tick 一动作
        }
      }
    }
    if (acted) {
      budget--;
      continue;
    }

    // 2) 否则接取一个同图、offered、非自委托的任务（确定性选取）。
    const aMap = aiMap(ai);
    const offered = all
      .filter((q) => {
        if (q.giverId === ai) return false;
        if (aMap == null || aiMap(q.giverId) !== aMap) return false;
        const p = questStore.getProgress(q.id, ai);
        return !p || p.status === "offered";
      })
      .map((q) => ({ id: q.id, giverId: q.giverId }));
    const pick = resolveAiQuestPick(ai, offered);
    if (pick) {
      const r = acceptQuest(ai, pick);
      if (r.ok) {
        accepted.push(pick);
        budget--;
      }
    }
  }
  return { accepted, completed };
}
