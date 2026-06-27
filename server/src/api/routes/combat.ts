// server/src/api/routes/combat.ts — Phase 10 战斗端点（WX-COMBAT-REQ-002）。挂载于 /api。
//   POST /api/attack { attackerId, targetId }  -> 被控攻击者对在场目标攻击（命令+规则+单事务+combat_attack 事件）
//
// 红线：仅**被控**攻击者可发起外部攻击命令（getControlledBy，守 WX-SEC-REQ-001）；
//       结算经 core/combat.resolveAttack（LLM 不裁定胜负）；hp 复用 Phase 4 持久化、重启恢复。

import { Router } from "express";
import type { Request, Response } from "express";
import { appContext } from "../../services/app-context.js";
import { getControlledBy } from "../../store/character-state-store.js";
import { attack } from "../../services/combat-service.js";

const router = Router();

const HTTP_FOR_CODE: Record<string, number> = {
  not_found: 404,
  self_target: 400,
  attacker_defeated: 409,
  target_defeated: 409,
  cross_map: 409,
  out_of_range: 409,
};

function characterExists(characterId: string): boolean {
  try {
    appContext.characterManager.getProfile(characterId);
    return true;
  } catch {
    return false;
  }
}

// POST /api/attack
router.post("/attack", (req: Request, res: Response) => {
  const { attackerId, targetId } = req.body ?? {};
  if (typeof attackerId !== "string" || typeof targetId !== "string") {
    res.status(400).json({ error: "attackerId, targetId are required" });
    return;
  }
  if (!characterExists(attackerId) || !characterExists(targetId)) {
    res.status(404).json({ error: "Character not found" });
    return;
  }
  if (!getControlledBy(attackerId)) {
    res.status(409).json({ ok: false, code: "not_controlled", error: "只有被控角色可发起攻击" });
    return;
  }

  const r = attack(attackerId, targetId);
  if (!r.ok) {
    res.status(HTTP_FOR_CODE[r.code] ?? 409).json({ ok: false, code: r.code, error: r.message });
    return;
  }
  res.json({
    ok: true,
    eventId: r.eventId,
    attackerId,
    targetId,
    damage: r.damage,
    targetHpBefore: r.targetHpBefore,
    targetHpAfter: r.targetHpAfter,
    defeated: r.defeated,
  });
});

export default router;
