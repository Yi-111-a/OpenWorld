// server/src/core/combat.ts
// 战斗结算纯领域规则（Phase 10 / WX-COMBAT-REQ-001）。零 IO、零 LLM、无挂钟/随机、可单测。
// LLM 永不裁定胜负 / 永不直接改 hp：所有 hp 变化经此规则 + 命令 + 单事务 + 事件（守 WX-SEC-REQ-001）。
// 生命值复用 Phase 4（character_needs.hp），故无需新表、重启自动恢复。

import type { PartyState } from "./economy.js";

export const DEFAULT_ATTACK_POWER = 20;
export const MIN_DAMAGE = 1;
export const HP_MAX = 100;
export const HP_MIN = 0;
export const DEFAULT_INTERACT_RADIUS_PX = 96;

export type AttackError =
  | "self_target"
  | "attacker_defeated"
  | "target_defeated"
  | "cross_map"
  | "out_of_range";

export interface Combatant extends PartyState {
  hp: number;
  /** 攻击力（缺省 20）。 */
  attackPower?: number;
  /** 防御力（缺省 0）。 */
  defense?: number;
}

export interface ResolveAttackParams {
  attacker: Combatant;
  target: Combatant;
  interactRadiusPx?: number;
}

export type ResolveAttackResult =
  | { ok: false; code: AttackError; message: string }
  | {
      ok: true;
      damage: number;
      targetHpBefore: number;
      targetHpAfter: number;
      defeated: boolean;
    };

function clampHp(v: number): number {
  return Math.max(HP_MIN, Math.min(HP_MAX, Math.round(v)));
}

/** 近邻判定（与经济一致）：必须同图；双方都有坐标时再叠加半径校验。 */
function proximityError(a: PartyState, t: PartyState, radiusPx: number): "cross_map" | "out_of_range" | null {
  if ((a.mapId ?? null) !== (t.mapId ?? null)) return "cross_map";
  if (a.pos && t.pos) {
    const d = Math.hypot(a.pos.x - t.pos.x, a.pos.y - t.pos.y);
    if (d > radiusPx) return "out_of_range";
  }
  return null;
}

/**
 * WX-COMBAT-REQ-001 — 结算一次攻击（确定性）。
 * 伤害 = max(1, attackPower - defense)；targetHpAfter = clamp(hp - damage, 0, 100)；hp=0 → defeated。
 */
export function resolveAttack(params: ResolveAttackParams): ResolveAttackResult {
  const { attacker, target } = params;
  const radius = params.interactRadiusPx ?? DEFAULT_INTERACT_RADIUS_PX;

  if (attacker.id === target.id) {
    return { ok: false, code: "self_target", message: "不能攻击自己" };
  }
  if (attacker.hp <= 0) {
    return { ok: false, code: "attacker_defeated", message: "你已倒下，无法攻击" };
  }
  if (target.hp <= 0) {
    return { ok: false, code: "target_defeated", message: "目标已被击败" };
  }
  const prox = proximityError(attacker, target, radius);
  if (prox === "cross_map") {
    return { ok: false, code: "cross_map", message: "目标不在同一张地图" };
  }
  if (prox === "out_of_range") {
    return { ok: false, code: "out_of_range", message: "离目标太远，先靠近些" };
  }

  const power = attacker.attackPower ?? DEFAULT_ATTACK_POWER;
  const defense = target.defense ?? 0;
  const damage = Math.max(MIN_DAMAGE, Math.round(power - defense));
  const targetHpBefore = clampHp(target.hp);
  const targetHpAfter = clampHp(targetHpBefore - damage);

  return {
    ok: true,
    damage,
    targetHpBefore,
    targetHpAfter,
    defeated: targetHpAfter === 0,
  };
}
