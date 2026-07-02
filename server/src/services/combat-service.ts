// server/src/services/combat-service.ts — Phase 10 战斗结算（WX-COMBAT-REQ-002）。
// 命令 + 纯规则（core/combat.resolveAttack）+ 单事务 + 领域事件。端点（被控守门）与模拟层 AI 共用此服务；
// 本服务**不**查 controlledBy（那是端点职责）。hp 复用 Phase 4 character_needs（保留体力）→ 重启自动恢复。
// 守 WX-SEC-REQ-001：LLM 不裁定胜负、不直接改 hp。

import { appContext } from "./app-context.js";
import { getDb } from "../store/db.js";
import * as needsStore from "../store/needs-store.js";
import { getCharacterPosition } from "../store/character-state-store.js";
import { appendEvent } from "../store/event-store.js";
import { generateId } from "../utils/id-generator.js";
import { absoluteTick, getTicksPerScene } from "../utils/time-helpers.js";
import { settleNeeds, staminaDecayPerTick, NEEDS_MAX, type NeedsRow } from "../core/needs.js";
import { resolveAttack, DEFAULT_INTERACT_RADIUS_PX, type AttackError } from "../core/combat.js";
import type { PartyState } from "../core/economy.js";
import { applyReputationForEvent } from "./reputation-service.js";

interface CharManagerLike {
  getState(id: string): { mapId?: string | null; location: string };
}
interface WorldManagerLike {
  getCurrentTime(): { day: number; tick: number };
}

export interface CombatServiceOpts {
  characterManager?: CharManagerLike;
  worldManager?: WorldManagerLike;
}

export type CombatResult =
  | { ok: true; eventId: string; damage: number; targetHpBefore: number; targetHpAfter: number; defeated: boolean }
  | { ok: false; code: AttackError | "not_found"; message: string };

function rowOrFull(id: string, tick: number): NeedsRow {
  return needsStore.getNeedsRow(id) ?? { hp: NEEDS_MAX, stamina: NEEDS_MAX, updatedTick: tick };
}

/**
 * WX-COMBAT-REQ-002 — 结算一次攻击并落库（单事务改目标 hp + combat_attack 事件）。
 * actor 无关被控（端点另加守门）；hp 变化复用 Phase 4 持久化。
 */
export function attack(attackerId: string, targetId: string, opts: CombatServiceOpts = {}): CombatResult {
  const cm: CharManagerLike = opts.characterManager ?? appContext.characterManager;
  const wm: WorldManagerLike = opts.worldManager ?? appContext.worldManager;

  const stateOf = (id: string): { mapId: string | null; location: string } | null => {
    try {
      const s = cm.getState(id);
      return { mapId: s.mapId ?? null, location: s.location };
    } catch {
      return null;
    }
  };

  const aState = stateOf(attackerId);
  const tState = stateOf(targetId);
  if (!aState || !tState) return { ok: false, code: "not_found", message: "角色不存在" };

  const time = wm.getCurrentTime();
  const absTick = absoluteTick(time);
  const decay = staminaDecayPerTick(getTicksPerScene());

  const aNeeds = settleNeeds(rowOrFull(attackerId, absTick), absTick, decay);
  const tNeeds = settleNeeds(rowOrFull(targetId, absTick), absTick, decay);

  const attackerParty: PartyState = { id: attackerId, mapId: aState.mapId, location: aState.location, pos: getCharacterPosition(attackerId) };
  const targetParty: PartyState = { id: targetId, mapId: tState.mapId, location: tState.location, pos: getCharacterPosition(targetId) };

  const result = resolveAttack({
    attacker: { ...attackerParty, hp: aNeeds.hp },
    target: { ...targetParty, hp: tNeeds.hp },
    interactRadiusPx: DEFAULT_INTERACT_RADIUS_PX,
  });
  if (!result.ok) return result;

  const eventId = generateId();
  const tx = getDb().transaction(() => {
    // 仅改 hp，保留（已结算的）体力。
    needsStore.setNeeds(targetId, result.targetHpAfter, tNeeds.stamina, absTick);
    appendEvent({
      id: eventId,
      gameDay: time.day,
      gameTick: time.tick,
      type: "combat_attack",
      actorId: attackerId,
      targetId,
      location: tState.location,
      data: {
        attackerId,
        targetId,
        damage: result.damage,
        targetHpBefore: result.targetHpBefore,
        targetHpAfter: result.targetHpAfter,
        defeated: result.defeated,
      },
      tags: ["combat"],
    });
    // Phase 15（WX-REP-REQ-007）：受害者对攻击者声望 -20（combat_attack）。同事务、确定性、不经 LLM。
    // 镜像 Phase 8 quest_completed 的接线：delta=0 或边界无变化时 applyReputationForEvent 自身不发事件。
    applyReputationForEvent({
      holderId: targetId, // 受害者（声望持有者）
      towardId: attackerId, // 攻击者（其声望被降低）
      eventType: "combat_attack",
      gameTime: time,
      location: tState.location,
    });
  });
  tx();

  return {
    ok: true,
    eventId,
    damage: result.damage,
    targetHpBefore: result.targetHpBefore,
    targetHpAfter: result.targetHpAfter,
    defeated: result.defeated,
  };
}
