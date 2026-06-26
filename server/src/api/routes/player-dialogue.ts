// server/src/api/routes/player-dialogue.ts
// WX-MOVE-REQ-006 — 玩家主动对话端点：POST /api/player-dialogue { characterId, targetId }
// 仅被控角色可发起；走既有对话执行路径产生并落库对话与记忆。

import { Router } from "express";
import type { Request, Response } from "express";
import { appContext } from "../../services/app-context.js";
import { getControlledBy } from "../../store/character-state-store.js";
import { runPlayerDialogue } from "../player-dialogue-runner.js";

const router = Router();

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
    const result = await runPlayerDialogue(
      {
        dialogueGenerator: appContext.dialogueGenerator,
        worldManager: appContext.worldManager,
        characterManager: appContext.characterManager,
      },
      characterId,
      targetId,
    );
    res.json({ ok: true, ...result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `player dialogue failed: ${msg}` });
  }
});

export default router;
