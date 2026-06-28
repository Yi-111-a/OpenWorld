// server/src/services/combat-ai.ts — Phase 10 AI 自主战斗（反击）（WX-COMBAT-REQ-003）。
// 模拟层（服务端可信）：非被控 AI 若"近期被攻击且攻击者在场存活"，经**同一** combat-service.attack 反击一次。
// 确定性、有界：每 AI 每 tick ≤1 反击、全局 ≤ maxAttacksPerTick；被控 actor 排除；LLM 不参与（守 WX-SEC-REQ-001）。
// 无任何 combat_attack 事件（如基线世界）→ 恒不动作 → 基线逐字节不变。

import { appContext } from "./app-context.js";
import { queryEvents } from "../store/event-store.js";
import { listControlledCharacterIds } from "../store/character-state-store.js";
import { absoluteTick } from "../utils/time-helpers.js";
import { attack } from "./combat-service.js";

interface CharManagerLike {
  getState(id: string): { mapId?: string | null; location: string };
}
interface WorldManagerLike {
  getCurrentTime(): { day: number; tick: number };
}

export interface StepAiCombatOpts {
  maxAttacksPerTick?: number;
  /** 反击窗口：只反击"最近 windowTicks 个 tick 内"的来袭（默认 2）。 */
  windowTicks?: number;
  characterManager?: CharManagerLike;
  worldManager?: WorldManagerLike;
}

export interface StepAiCombatResult {
  attacks: Array<{ by: string; target: string }>;
}

/**
 * WX-COMBAT-REQ-003 — 让非被控 AI 反击近期攻击者。每个 AI 每 tick 至多一次反击、全局有界。
 * 存活/同图/已被击败等校验交由 combat-service.attack（同一纯规则）裁定，失败则跳过。
 */
export function stepAiCombat(aiIds: string[], opts: StepAiCombatOpts = {}): StepAiCombatResult {
  const attacks: Array<{ by: string; target: string }> = [];
  let budget = Math.max(0, Math.floor(opts.maxAttacksPerTick ?? 8));
  const window = Math.max(0, Math.floor(opts.windowTicks ?? 2));

  const cm: CharManagerLike = opts.characterManager ?? appContext.characterManager;
  const wm: WorldManagerLike = opts.worldManager ?? appContext.worldManager;

  const controlled = new Set(listControlledCharacterIds());
  const now = absoluteTick(wm.getCurrentTime());
  const incoming = queryEvents({ type: "combat_attack" }); // 升序（day,tick,rowid）

  for (const ai of [...aiIds].sort((a, b) => a.localeCompare(b))) {
    if (budget <= 0) break;
    if (controlled.has(ai)) continue;

    // 最近一次以 ai 为 target 的来袭。
    let latest: (typeof incoming)[number] | null = null;
    for (const e of incoming) {
      if (e.targetId === ai) latest = e;
    }
    if (!latest || !latest.actorId || latest.actorId === ai) continue;

    // 窗口：太久以前的来袭不再反击（避免无限往返/翻旧账）。
    if (now - absoluteTick({ day: latest.gameDay, tick: latest.gameTick }) > window) continue;

    const aggressor = latest.actorId;
    const r = attack(ai, aggressor, { characterManager: cm, worldManager: wm });
    if (r.ok) {
      attacks.push({ by: ai, target: aggressor });
      budget--;
    }
  }

  return { attacks };
}
