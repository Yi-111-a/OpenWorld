// server/src/services/quest-ai.ts — Phase 7 AI 自主接取/完成任务（WX-QUEST-REQ-007）。
// 模拟层（服务端内部可信）：AI 经**同一** quest-service（命令+规则+事件）接取/完成，无需 controlledBy、LLM 不参与裁定。
// 确定性、有界：每 tick 每个 AI 至多一动作，且全局 ≤ maxPerTick。

import { appContext } from "./app-context.js";
import { getDb } from "../store/db.js";
import * as questStore from "../store/quest-store.js";
import { appendEvent } from "../store/event-store.js";
import { getControlledBy } from "../store/character-state-store.js";
import { generateId } from "../utils/id-generator.js";
import { acceptQuest, completeQuest } from "./quest-service.js";
import { resolveAiQuestPick, resolveAiQuestAbandon } from "../core/quests.js";
import { applyReputationForEvent } from "./reputation-service.js";

function aiMap(id: string): string | null {
  try {
    return appContext.characterManager.getState(id).mapId ?? null;
  } catch {
    return null;
  }
}

function charLocation(id: string): string {
  try {
    return appContext.characterManager.getState(id).location ?? "main_area";
  } catch {
    return "main_area";
  }
}

/**
 * 让 AI 角色（非被控）确定性地放弃/完成/接取任务。每个 AI 每 tick 至多一动作：
 * 优先放弃"已接取且超时（≥2 游戏日未完成）"的任务（WX-QUEST-REQ-008，回 offered + quest_abandoned 事件），
 * 否则完成"已接取且条件已满足"的任务，否则接取一个同图 offered 任务（WX-QUEST-REQ-009 分散选取）。
 * 被控角色（controlledBy 非空）跳过一切自动动作。
 * @param aiIds 角色 id（确定性顺序由调用方保证，例如已排序；被控者内部跳过）
 * @param maxPerTick 全局动作上限（有界；放弃/完成/接取均计入）
 */
export function stepAiQuests(aiIds: string[], maxPerTick = 4): { accepted: string[]; completed: string[]; abandoned: string[] } {
  const accepted: string[] = [];
  const completed: string[] = [];
  const abandoned: string[] = [];
  let budget = Math.max(0, Math.floor(maxPerTick));
  const all = questStore.listAllQuests();
  const currentDay = appContext.worldManager.getCurrentTime().day;

  for (const ai of [...aiIds].sort((a, b) => a.localeCompare(b))) {
    if (budget <= 0) break;
    // 被控角色永不自动完成/接取/放弃（由玩家操作）。
    if (getControlledBy(ai) != null) continue;

    // 0) WX-QUEST-REQ-008：已接任务超时（≥2 游戏日未完成）→ 放弃回 offered（计入预算，每 AI 每 tick 一动作）。
    let acted = false;
    for (const q of all) {
      const p = questStore.getProgress(q.id, ai);
      if (p?.status === "accepted" && resolveAiQuestAbandon(p.acceptedDay, currentDay)) {
        const time = appContext.worldManager.getCurrentTime();
        const location = charLocation(ai);
        const eventId = generateId();
        const quest = questStore.getQuest(q.id);
        const giverId = quest?.giverId;
        const tx = getDb().transaction(() => {
          questStore.markAbandoned(q.id, ai);
          appendEvent({
            id: eventId,
            gameDay: time.day,
            gameTick: time.tick,
            type: "quest_abandoned",
            actorId: ai,
            targetId: giverId,
            location,
            data: { questId: q.id, receiverId: ai },
            tags: ["quest"],
          });
          // 委托人对放弃者声望按纯规则变化（quest_abandoned 映射由 WX-REP-REQ-007 提供；映射为 0 时本调用无副作用）。
          if (giverId) {
            applyReputationForEvent({
              holderId: giverId,
              towardId: ai,
              eventType: "quest_abandoned",
              gameTime: time,
              location,
            });
          }
        });
        tx();
        abandoned.push(q.id);
        acted = true;
        break; // 每 AI 每 tick 一动作
      }
    }
    if (acted) {
      budget--;
      continue;
    }

    // 1) 尝试完成一个已接取的任务（条件由 completeQuest 内部判定）。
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

    // 2) 否则接取一个同图、offered、非自委托的任务（确定性选取）。单图世界两边 mapId 都是
    // null，仍算"同图"（同 quest-service.ts 的 sameMap 修复说明），不能因为都是 null 就
    // 判定跨图排除掉——此前的写法会让单图世界（本项目绝大多数世界）里 AI 永远接不到任务。
    const aMap = aiMap(ai);
    const offered = all
      .filter((q) => {
        if (q.giverId === ai) return false;
        if (aiMap(q.giverId) !== aMap) return false;
        // WX-QUEST-REQ-010：过期任务不再进入 AI 的可接候选池（同 resolveAcceptQuest 的过期拒绝一致）。
        if ((q.availability ?? "open") === "expired") return false;
        // WX-QUEST-REQ-011：前置任务对该 AI 未完成 → 不进入候选池（同 resolveAcceptQuest 一致，
        // 避免 AI 试图越级接取、也避免候选池混入注定被拒绝的任务浪费一次确定性选取）。
        if (q.prerequisiteQuestId) {
          const prereqStatus = questStore.getProgress(q.prerequisiteQuestId, ai)?.status ?? null;
          if (prereqStatus !== "completed") return false;
        }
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
  return { accepted, completed, abandoned };
}
