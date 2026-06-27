// server/src/services/reputation-service.ts — Phase 8 声望事件驱动累积（WX-REP-REQ-003）。
// 在既有命令路径（买/卖/完成任务）的**同一事务内**，落库主变化后调用本服务：
//   纯规则 resolveReputationDelta(eventType) → delta（不经 LLM，守 WX-SEC-REQ-001）
//   → bumpReputation 落库 → 追加 reputation_changed 领域事件。
// 同步执行（better-sqlite3），被既有 db.transaction 包裹即参与原子性。
// 本服务**不**检查 controlledBy（那是端点的职责），与 quest-service 一致。

import { appendEvent } from "../store/event-store.js";
import { bumpReputation, getReputation } from "../store/reputation-store.js";
import { resolveReputationDelta } from "../core/reputation.js";
import { generateId } from "../utils/id-generator.js";
import type { GameTime, SimEventType } from "../types/index.js";

export interface ApplyReputationParams {
  /** 声望持有者（通常是 NPC：卖家 / 委托人）。 */
  holderId: string;
  /** 声望对象（通常是被控玩家角色：买家 / 受托人）。 */
  towardId: string;
  /** 触发事件类型（决定 delta）。 */
  eventType: SimEventType;
  gameTime: GameTime;
  location?: string;
}

export interface ApplyReputationResult {
  delta: number;
  scoreBefore: number;
  scoreAfter: number;
  eventId: string;
}

/**
 * WX-REP-REQ-003 — 把一次领域事件按纯规则映射为声望变化并落库 + 追加 reputation_changed 事件。
 * delta=0（与声望无关的事件）→ 不写、不发事件，返回 null。
 * 自身对自身（holder===toward）不计声望。
 */
export function applyReputationForEvent(params: ApplyReputationParams): ApplyReputationResult | null {
  const { holderId, towardId, eventType, gameTime } = params;
  if (!holderId || !towardId || holderId === towardId) return null;

  const delta = resolveReputationDelta(eventType);
  if (delta === 0) return null;

  const scoreBefore = getReputation(holderId, towardId);
  const scoreAfter = bumpReputation(holderId, towardId, delta, gameTime);
  if (scoreAfter === scoreBefore) {
    // 已在边界（已 +100 / -100），无实际变化 → 不发噪声事件。
    return null;
  }

  const eventId = generateId();
  appendEvent({
    id: eventId,
    gameDay: gameTime.day,
    gameTick: gameTime.tick,
    type: "reputation_changed",
    actorId: towardId, // 行为发起者（其声望被改变）
    targetId: holderId, // 声望持有者（对 towardId 的看法变化）
    location: params.location ?? "",
    data: {
      holderId,
      towardId,
      sourceType: eventType,
      delta,
      scoreBefore,
      scoreAfter,
    },
    tags: ["reputation"],
  });

  return { delta, scoreBefore, scoreAfter, eventId };
}
