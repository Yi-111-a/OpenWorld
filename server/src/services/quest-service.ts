// server/src/services/quest-service.ts — Phase 7 任务的权威接取/完成（WX-QUEST-REQ-003/004/007）。
// 命令 + 规则（core/quests.resolve*）+ 单事务 + 领域事件 + 给予者记忆。
// 端点（外部命令，被控守门）与模拟层 AI 都调用此服务；此服务**不**检查 controlledBy（那是端点的职责）。

import { appContext } from "./app-context.js";
import { getDb } from "../store/db.js";
import * as questStore from "../store/quest-store.js";
import * as economyStore from "../store/economy-store.js";
import { appendEvent, queryEvents } from "../store/event-store.js";
import { getCharacterPosition } from "../store/character-state-store.js";
import { getReputation } from "../store/reputation-store.js";
import { generateId } from "../utils/id-generator.js";
import { resolveAcceptQuest, resolveCompleteQuest, type QuestRuleError } from "../core/quests.js";
import { DEFAULT_INTERACT_RADIUS_PX } from "../core/economy.js";
import { applyReputationForEvent } from "./reputation-service.js";

export type QuestServiceResult =
  | { ok: true; eventId: string; rewardGold?: number }
  | { ok: false; code: QuestRuleError; message: string };

function charState(id: string): { mapId: string | null; location: string } | null {
  try {
    const s = appContext.characterManager.getState(id);
    return { mapId: s.mapId ?? null, location: s.location };
  } catch {
    return null;
  }
}

/**
 * 单图世界（`mapId` 恒为 null，只有真正的多图世界才会给角色分配非空 mapId）里，两个角色的
 * `mapId` 都是 null——这仍然算"同图"（唯一的那张图），不能因为"两边都不知道具体是哪张图"就
 * 判定为跨图。此前的实现要求 `mapId != null` 才算同图，导致单图世界（本项目绝大多数世界）里
 * 任务系统的接取/完成/可见性全部误判为跨图，永远无法通过——真机复现：新造的单图世界任务
 * 一条都接不了。修复：直接比较两边 `mapId`（含 null）是否相等。
 */
function sameMap(a: string, b: string): boolean {
  const sa = charState(a);
  const sb = charState(b);
  return !!sa && !!sb && sa.mapId === sb.mapId;
}

function inventoryNames(id: string): string[] {
  return economyStore.getInventory(id).map((i) => i.name);
}

function isNear(a: string, b: string): boolean {
  const pa = getCharacterPosition(a);
  const pb = getCharacterPosition(b);
  if (!pa || !pb) return false;
  return Math.hypot(pa.x - pb.x, pa.y - pb.y) <= DEFAULT_INTERACT_RADIUS_PX;
}

// 是否曾与 target 对话（任一方向）：查 dialogue 事件的 actor/target/participants。
function dialoguedTargets(receiverId: string, targetId: string | undefined): string[] {
  if (!targetId) return [];
  const evs = queryEvents({ type: "dialogue" });
  const hit = evs.some((e) => {
    const parts = Array.isArray((e.data as { participants?: unknown })?.participants)
      ? ((e.data as { participants: string[] }).participants)
      : [];
    const pair = (e.actorId === receiverId && e.targetId === targetId) || (e.actorId === targetId && e.targetId === receiverId);
    return pair || (parts.includes(receiverId) && parts.includes(targetId));
  });
  return hit ? [targetId] : [];
}

/** WX-QUEST-REQ-003 — 接取任务（actor 无关；端点另加被控守门）。 */
export function acceptQuest(actorId: string, questId: string): QuestServiceResult {
  const quest = questStore.getQuest(questId);
  if (!quest) return { ok: false, code: "not_found", message: "任务不存在" };
  const progress = questStore.getProgress(questId, actorId);
  // WX-QUEST-REQ-011：查前置任务对同一 actor 的完成状态（无前置则为 null，视为已满足）。
  const prerequisiteStatus = quest.prerequisiteQuestId
    ? questStore.getProgress(quest.prerequisiteQuestId, actorId)?.status ?? null
    : null;
  const r = resolveAcceptQuest({
    quest,
    progress,
    actorId,
    sameMap: sameMap(actorId, quest.giverId),
    // WX-REP-REQ-005：委托人对接取者声望过低（戒备）→ 不愿托付。
    giverReputationTowardActor: getReputation(quest.giverId, actorId),
    prerequisiteStatus,
  });
  if (!r.ok) return r;

  const time = appContext.worldManager.getCurrentTime();
  const eventId = generateId();
  const location = charState(actorId)?.location ?? "main_area";
  const tx = getDb().transaction(() => {
    questStore.markAccepted(questId, actorId, time.day, time.tick);
    appendEvent({
      id: eventId,
      gameDay: time.day,
      gameTick: time.tick,
      type: "quest_accepted",
      actorId,
      targetId: quest.giverId,
      location,
      data: { questId, title: quest.title },
      tags: ["quest"],
    });
  });
  tx();
  return { ok: true, eventId };
}

/** WX-QUEST-REQ-004 — 完成任务 + 发奖（actor 无关；单事务 + 事件 + 给予者记忆）。 */
export function completeQuest(actorId: string, questId: string): QuestServiceResult {
  const quest = questStore.getQuest(questId);
  if (!quest) return { ok: false, code: "not_found", message: "任务不存在" };
  const progress = questStore.getProgress(questId, actorId);
  const conditionMap = quest.targetId ? sameMap(actorId, quest.targetId) : sameMap(actorId, quest.giverId);
  const r = resolveCompleteQuest({
    quest: { type: quest.type, itemName: quest.itemName, targetId: quest.targetId },
    progress,
    receiverInventoryNames: inventoryNames(actorId),
    nearTargetId: quest.targetId ? isNear(actorId, quest.targetId) : false,
    dialoguedTargetIds: dialoguedTargets(actorId, quest.targetId),
    sameMap: conditionMap,
  });
  if (!r.ok) return r;

  const time = appContext.worldManager.getCurrentTime();
  const eventId = generateId();
  const location = charState(actorId)?.location ?? "main_area";
  const consume = r.consumeItem;

  const tx = getDb().transaction(() => {
    if (consume) {
      const item = economyStore.getInventory(actorId).find((i) => i.name === consume);
      if (item) economyStore.removeInventoryItem(actorId, item.name, item.kind, 1);
    }
    economyStore.setGold(actorId, economyStore.getGold(actorId) + quest.rewardGold);
    for (const it of quest.rewardItems ?? []) {
      economyStore.addInventoryItem({ id: generateId(), ownerId: actorId, kind: it.kind, name: it.name, qty: it.qty, day: time.day, tick: time.tick });
    }
    questStore.markCompleted(questId, actorId, time.day, time.tick);
    appendEvent({
      id: eventId,
      gameDay: time.day,
      gameTick: time.tick,
      type: "quest_completed",
      actorId,
      targetId: quest.giverId,
      location,
      data: { questId, title: quest.title, rewardGold: quest.rewardGold },
      tags: ["quest"],
    });
    // Phase 8（WX-REP-REQ-003）：委托人对受托人声望 +（quest_completed，最强正向）。同事务、确定性、不经 LLM。
    applyReputationForEvent({
      holderId: quest.giverId,
      towardId: actorId,
      eventType: "quest_completed",
      gameTime: time,
      location,
    });
  });
  tx();

  // 给予者把"被帮忙"写入记忆（影响后续对话/声望，接 Phase 8）。
  try {
    const receiverName = appContext.characterManager.getProfile(actorId).name;
    appContext.characterManager.memoryManager.addMemory({
      characterId: quest.giverId,
      type: "experience",
      content: `${receiverName}帮我完成了「${quest.title}」。`,
      gameTime: time,
      importance: 6,
      emotionalValence: 1,
      emotionalIntensity: 3,
      relatedCharacters: [actorId],
      relatedLocation: charState(quest.giverId)?.location ?? "main_area",
      tags: ["quest"],
    });
  } catch {
    // 记忆写入失败不影响发奖（已落库）。
  }
  return { ok: true, eventId, rewardGold: quest.rewardGold };
}

/** 某被控/任意角色可见的任务（同图 giver 的 + 自己的进度）。供 GET /api/quests。 */
export function listVisibleQuests(characterId: string): Array<{
  id: string; giverId: string; type: string; itemName?: string; targetId?: string;
  title: string; description: string; rewardGold: number; status: string;
}> {
  const myMap = charState(characterId)?.mapId ?? null;
  const out: ReturnType<typeof listVisibleQuests> = [];
  for (const q of questStore.listAllQuests()) {
    if (q.giverId === characterId) continue;
    const giverMap = charState(q.giverId)?.mapId ?? null;
    const progress = questStore.getProgress(q.id, characterId);
    const status = progress?.status ?? "offered";
    // offered 仅在同图可见；accepted/completed 始终可见（自己的进度）。单图世界两边 mapId
    // 都是 null，仍算"同图"（见 sameMap 的同一条修复说明），不能因为都是 null 就判定不可见。
    if (status === "offered" && giverMap !== myMap) continue;
    // WX-QUEST-REQ-010：已过期的 offer 不再展示给尚未接取的人（自己已 accepted/completed 的
    // 永不会是 expired quest——过期判定本身排除了这类 quest，见 expireStaleOfferedQuests）。
    if (status === "offered" && (q.availability ?? "open") === "expired") continue;
    // WX-QUEST-REQ-011：前置任务对当前 viewer 未完成 → 隐藏（不展示为 offered，体验上是"未解锁"
    // 而非"可见但拒绝"）。
    if (status === "offered" && q.prerequisiteQuestId) {
      const prereqStatus = questStore.getProgress(q.prerequisiteQuestId, characterId)?.status ?? null;
      if (prereqStatus !== "completed") continue;
    }
    out.push({
      id: q.id,
      giverId: q.giverId,
      type: q.type,
      itemName: q.itemName,
      targetId: q.targetId,
      title: q.title,
      description: q.description,
      rewardGold: q.rewardGold,
      status,
    });
  }
  return out;
}
