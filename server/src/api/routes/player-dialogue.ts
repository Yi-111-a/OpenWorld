// server/src/api/routes/player-dialogue.ts
// WX-MOVE-REQ-006 / WX-MOVE-REQ-007 — 玩家主动对话端点（多轮自由聊天）：
//   POST /api/player-dialogue        { characterId, targetId }            → 发起（NPC 先开口）
//   POST /api/player-dialogue/say    { conversationId, characterId, message } → 续接一轮
//   POST /api/player-dialogue/end    { conversationId }                   → 收尾（幂等）
// 仅被控角色可发起/续接；内容走既有对话执行路径产生并落库（守 WX-SEC-REQ-001）。

import { Router } from "express";
import type { Request, Response } from "express";
import { appContext } from "../../services/app-context.js";
import { getControlledBy } from "../../store/character-state-store.js";
import {
  startPlayerDialogue,
  sayInPlayerDialogue,
  endPlayerDialogue,
  type PlayerDialogueDeps,
} from "../player-dialogue-runner.js";

const router = Router();

function deps(): PlayerDialogueDeps {
  return {
    dialogueGenerator: appContext.dialogueGenerator,
    worldManager: appContext.worldManager,
    characterManager: appContext.characterManager,
  };
}

// 发起：被控角色对邻近 AI 角色开聊，目标 NPC 先招呼一句（不收尾）。
router.post("/player-dialogue", async (req: Request, res: Response) => {
  const { characterId, targetId } = req.body ?? {};

  if (typeof characterId !== "string" || characterId.trim().length === 0) {
    return res.status(400).json({ error: "characterId is required" });
  }
  if (typeof targetId !== "string" || targetId.trim().length === 0) {
    return res.status(400).json({ error: "targetId is required" });
  }
  if (characterId === targetId) {
    return res.status(400).json({ error: "characterId and targetId must differ" });
  }

  try {
    appContext.characterManager.getProfile(characterId);
    appContext.characterManager.getProfile(targetId);
  } catch {
    return res.status(404).json({ error: "Character not found" });
  }

  // 仅被控角色（玩家附身）可主动发起对话。
  if (!getControlledBy(characterId)) {
    return res.status(409).json({ error: "Initiator is not under player control" });
  }

  try {
    const result = await startPlayerDialogue(deps(), characterId, targetId);
    res.json({ ok: true, ...result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `player dialogue failed: ${msg}` });
  }
});

// 续接：玩家说一句 → 追加玩家原文轮 + NPC 回话轮。
router.post("/player-dialogue/say", async (req: Request, res: Response) => {
  const { conversationId, characterId, message } = req.body ?? {};

  if (typeof conversationId !== "string" || conversationId.trim().length === 0) {
    return res.status(400).json({ ok: false, code: "bad_request", error: "conversationId is required" });
  }
  if (typeof characterId !== "string" || characterId.trim().length === 0) {
    return res.status(400).json({ ok: false, code: "bad_request", error: "characterId is required" });
  }
  if (typeof message !== "string") {
    return res.status(400).json({ ok: false, code: "bad_request", error: "message is required" });
  }
  // 仅被控参与者可说话。
  if (!getControlledBy(characterId)) {
    return res.status(400).json({ ok: false, code: "bad_request", error: "speaker is not under player control" });
  }

  try {
    const outcome = await sayInPlayerDialogue(deps(), conversationId, characterId, message);
    if (!outcome.ok) {
      const status = outcome.code === "dialogue_expired" ? 409 : 400;
      return res.status(status).json({ ok: false, code: outcome.code });
    }
    res.json({ ok: true, conversationId: outcome.conversationId, turns: outcome.turns, events: outcome.events, done: outcome.done });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ ok: false, code: "server_error", error: `player dialogue say failed: ${msg}` });
  }
});

// 收尾：写双方记忆 + 落 complete 事件 + 删会话（幂等：会话不存在也返回成功）。
router.post("/player-dialogue/end", async (req: Request, res: Response) => {
  const { conversationId } = req.body ?? {};

  if (typeof conversationId !== "string" || conversationId.trim().length === 0) {
    return res.status(400).json({ ok: false, code: "bad_request", error: "conversationId is required" });
  }

  try {
    const result = await endPlayerDialogue(deps(), conversationId);
    res.json({ ok: true, done: true, conversationId: result.conversationId, memoriesGenerated: result.memoriesGenerated });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ ok: false, code: "server_error", error: `player dialogue end failed: ${msg}` });
  }
});

export default router;
