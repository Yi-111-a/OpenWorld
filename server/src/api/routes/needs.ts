// server/src/api/routes/needs.ts
// 玩家数值与需求端点（Phase 4 / WX-NEED-REQ-002）。挂载于 /api（见 index.ts）。
//   GET  /api/needs/:characterId                          -> 结算衰减后的 {hp, stamina, max}
//   POST /api/use-item { characterId, itemName, itemKind } -> 被控者消耗物品恢复数值（落库 + 事件）
//
// 红线：仅被控角色可"用"物品（玩家输入经命令+校验+落库，守 WX-SEC-REQ-001）；
//       生命值/体力钳到 0–100；扣物品 + 改数值在单事务内原子完成。

import { Router } from "express";
import type { Request, Response } from "express";
import { appContext } from "../../services/app-context.js";
import { getDb } from "../../store/db.js";
import { getControlledBy } from "../../store/character-state-store.js";
import * as economyStore from "../../store/economy-store.js";
import * as needsStore from "../../store/needs-store.js";
import { appendEvent } from "../../store/event-store.js";
import { generateId } from "../../utils/id-generator.js";
import { absoluteTick, getTicksPerScene } from "../../utils/time-helpers.js";
import { settleNeeds, resolveItemEffect, applyEffect, staminaDecayPerTick, NEEDS_MAX, type NeedsRow } from "../../core/needs.js";

const router = Router();

/** 每 tick 体力衰减速率：每天 −20% 均摊到该世界一天的 tick 数。 */
function decayPerTick(): number {
  return staminaDecayPerTick(getTicksPerScene());
}

function characterExists(characterId: string): boolean {
  try {
    appContext.characterManager.getProfile(characterId);
    return true;
  } catch {
    return false;
  }
}

function currentAbsTick(): number {
  return absoluteTick(appContext.worldManager.getCurrentTime());
}

function rowOrFull(characterId: string, tick: number): NeedsRow {
  return needsStore.getNeedsRow(characterId) ?? { hp: NEEDS_MAX, stamina: NEEDS_MAX, updatedTick: tick };
}

// GET /api/needs/:characterId
router.get("/needs/:characterId", (req: Request, res: Response) => {
  const characterId = String(req.params.characterId);
  if (!characterExists(characterId)) {
    res.status(404).json({ error: "Character not found" });
    return;
  }
  const tick = currentAbsTick();
  const needs = settleNeeds(rowOrFull(characterId, tick), tick, decayPerTick());
  res.json({ characterId, hp: needs.hp, stamina: needs.stamina, max: NEEDS_MAX });
});

// POST /api/use-item
router.post("/use-item", (req: Request, res: Response) => {
  const { characterId, itemName, itemKind } = req.body ?? {};
  if (typeof characterId !== "string" || typeof itemName !== "string" || typeof itemKind !== "string") {
    res.status(400).json({ error: "characterId, itemName, itemKind are required" });
    return;
  }
  if (!characterExists(characterId)) {
    res.status(404).json({ error: "Character not found" });
    return;
  }
  if (!getControlledBy(characterId)) {
    res.status(409).json({ ok: false, code: "not_controlled", error: "只有被控角色可使用物品" });
    return;
  }

  const owned = economyStore.getInventory(characterId).find((i) => i.name === itemName && i.kind === itemKind);
  if (!owned || owned.qty < 1) {
    res.status(409).json({ ok: false, code: "not_owned", error: "背包里没有这件物品" });
    return;
  }

  const effect = resolveItemEffect(itemName, itemKind);
  if (!effect) {
    res.status(409).json({ ok: false, code: "not_usable", error: "这件物品不能食用/服用" });
    return;
  }

  const tick = currentAbsTick();
  const settled = settleNeeds(rowOrFull(characterId, tick), tick, decayPerTick());
  const after = applyEffect(settled, effect);
  const eventId = generateId();

  const tx = getDb().transaction(() => {
    economyStore.removeInventoryItem(characterId, itemName, itemKind, 1);
    needsStore.setNeeds(characterId, after.hp, after.stamina, tick);
    const time = appContext.worldManager.getCurrentTime();
    appendEvent({
      id: eventId,
      gameDay: time.day,
      gameTick: time.tick,
      type: "item_used",
      actorId: characterId,
      location: "",
      data: { itemName, itemKind, stat: effect.stat, amount: effect.amount, hpAfter: after.hp, staminaAfter: after.stamina },
      tags: ["needs"],
    });
  });
  tx();

  res.json({
    ok: true,
    eventId,
    needs: { hp: after.hp, stamina: after.stamina, max: NEEDS_MAX },
    used: { itemName, itemKind, stat: effect.stat, amount: effect.amount },
    inventory: economyStore.getInventory(characterId),
  });
});

export default router;
