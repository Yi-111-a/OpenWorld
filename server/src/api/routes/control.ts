// server/src/api/routes/control.ts
// WX-MOVE-REQ-001 — 接管/释放端点。挂载于 /api（见 index.ts）：
//   POST /api/control  { characterId }
//   POST /api/release  { characterId }
//   GET  /api/state            -> 当前控制状态

import { Router } from "express";
import type { Request, Response } from "express";
import { appContext } from "../../services/app-context.js";
import {
  controlCharacter,
  releaseCharacter,
  getControlState,
  CharacterNotFoundError,
} from "../../core/control-manager.js";

const router = Router();

function readCharacterId(req: Request, res: Response): string | null {
  const characterId = (req.body ?? {}).characterId;
  if (typeof characterId !== "string" || characterId.trim().length === 0) {
    res.status(400).json({ error: "characterId (non-empty string) is required" });
    return null;
  }
  return characterId;
}

// POST /api/control
router.post("/control", (req: Request, res: Response) => {
  const characterId = readCharacterId(req, res);
  if (characterId === null) return;
  try {
    const state = controlCharacter(appContext.characterManager, characterId);
    res.json({ ok: true, ...state });
  } catch (err) {
    if (err instanceof CharacterNotFoundError) {
      res.status(404).json({ error: "Character not found" });
      return;
    }
    throw err;
  }
});

// POST /api/release
router.post("/release", (req: Request, res: Response) => {
  const characterId = readCharacterId(req, res);
  if (characterId === null) return;
  try {
    const state = releaseCharacter(appContext.characterManager, characterId);
    res.json({ ok: true, ...state });
  } catch (err) {
    if (err instanceof CharacterNotFoundError) {
      res.status(404).json({ error: "Character not found" });
      return;
    }
    throw err;
  }
});

// GET /api/state
router.get("/state", (_req: Request, res: Response) => {
  res.json(getControlState(appContext.characterManager));
});

export default router;
