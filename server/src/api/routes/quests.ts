// server/src/api/routes/quests.ts — Phase 7 任务端点（WX-QUEST-REQ-003/004/005/006）。挂载于 /api。
//   GET  /api/quests?characterId=          -> 该角色可见任务（同图 giver 的 offered + 自己 accepted/completed）
//   POST /api/quest/accept   { questId, characterId }   -> 被控角色接取任务（命令+规则+事件）
//   POST /api/quest/complete { questId, characterId }   -> 被控角色完成任务（校验条件→单事务发奖+事件+给予者记忆）
//
// 红线：外部命令仅被控角色（getControlledBy，守 WX-SEC-REQ-001）；接取/完成经 core/quests.resolve* + 单事务。

import { Router } from "express";
import type { Request, Response } from "express";
import { appContext } from "../../services/app-context.js";
import { getControlledBy } from "../../store/character-state-store.js";
import * as economyStore from "../../store/economy-store.js";
import { acceptQuest, completeQuest, listVisibleQuests } from "../../services/quest-service.js";

const router = Router();

const HTTP_FOR_CODE: Record<string, number> = {
  not_found: 404,
  not_offered: 409,
  not_accepted: 409,
  cross_map: 409,
  self_giver: 409,
  already_completed: 409,
  condition_unmet: 409,
  low_reputation: 409,
};

function characterExists(characterId: string): boolean {
  try {
    appContext.characterManager.getProfile(characterId);
    return true;
  } catch {
    return false;
  }
}

// GET /api/quests?characterId=
router.get("/quests", (req: Request, res: Response) => {
  const characterId = typeof req.query.characterId === "string" ? req.query.characterId : "";
  if (!characterId || !characterExists(characterId)) {
    res.status(400).json({ error: "characterId required" });
    return;
  }
  res.json({ characterId, quests: listVisibleQuests(characterId) });
});

// POST /api/quest/accept
router.post("/quest/accept", (req: Request, res: Response) => {
  const { questId, characterId } = req.body ?? {};
  if (typeof questId !== "string" || typeof characterId !== "string") {
    res.status(400).json({ error: "questId, characterId are required" });
    return;
  }
  if (!characterExists(characterId)) {
    res.status(404).json({ error: "Character not found" });
    return;
  }
  if (!getControlledBy(characterId)) {
    res.status(409).json({ ok: false, code: "not_controlled", error: "只有被控角色可接取任务" });
    return;
  }
  const r = acceptQuest(characterId, questId);
  if (!r.ok) {
    res.status(HTTP_FOR_CODE[r.code] ?? 409).json({ ok: false, code: r.code, error: r.message });
    return;
  }
  res.json({ ok: true, eventId: r.eventId, quests: listVisibleQuests(characterId) });
});

// POST /api/quest/complete
router.post("/quest/complete", (req: Request, res: Response) => {
  const { questId, characterId } = req.body ?? {};
  if (typeof questId !== "string" || typeof characterId !== "string") {
    res.status(400).json({ error: "questId, characterId are required" });
    return;
  }
  if (!characterExists(characterId)) {
    res.status(404).json({ error: "Character not found" });
    return;
  }
  if (!getControlledBy(characterId)) {
    res.status(409).json({ ok: false, code: "not_controlled", error: "只有被控角色可完成任务" });
    return;
  }
  const r = completeQuest(characterId, questId);
  if (!r.ok) {
    res.status(HTTP_FOR_CODE[r.code] ?? 409).json({ ok: false, code: r.code, error: r.message });
    return;
  }
  res.json({
    ok: true,
    eventId: r.eventId,
    rewardGold: r.rewardGold,
    gold: economyStore.getGold(characterId),
    inventory: economyStore.getInventory(characterId),
    quests: listVisibleQuests(characterId),
  });
});

export default router;
