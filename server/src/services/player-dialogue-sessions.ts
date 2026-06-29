// server/src/services/player-dialogue-sessions.ts
// WX-MOVE-REQ-007 — 玩家自由多轮对话的「活动会话存活」层。
//
// 玩家按 F 发起的对话不再「一句开场即收尾」，而是一来一回、无硬上限，直到玩家点
// 「结束对话」。在那之前，进行中的会话必须在服务端存活，供后续 say 续接。本模块用
// 进程内 Map 保存进行中的会话（复用既有 DialogueSession 形状：participants /
// transcript / nextSpeaker / totalTurns…），并按 lastTouchedAt 惰性 TTL 清理。
//
// 红线（WX-SEC-REQ-001）：本模块只承载「进行中」的瞬态会话，绝不直接写权威状态；
// 所有权威落库仍走 event-store（事件）+ memory-manager（记忆）。
//
// 计时（lastTouchedAt / TTL）仅用于会话存活判定，属测量层挂钟，不进入任何权威游戏
// 状态。为可确定性测试，所有依赖时间的函数都接受可选 now 参数（缺省 Date.now()）。

import type { DialogueSession } from "../types/index.js";

/** 10 分钟未活动即视为过期，惰性清理。 */
export const PLAYER_DIALOGUE_SESSION_TTL_MS = 10 * 60 * 1000;

interface StoredSession {
  session: DialogueSession;
  lastTouchedAt: number;
}

const sessions = new Map<string, StoredSession>();

function isExpired(stored: StoredSession, now: number): boolean {
  return now - stored.lastTouchedAt >= PLAYER_DIALOGUE_SESSION_TTL_MS;
}

/** 惰性清理所有过期会话（在 get 时按需调用，也可显式调用）。 */
export function sweepExpiredSessions(now: number = Date.now()): void {
  for (const [id, stored] of sessions) {
    if (isExpired(stored, now)) sessions.delete(id);
  }
}

/** 登记一个活动会话（同 id 覆盖）。 */
export function createSession(session: DialogueSession, now: number = Date.now()): void {
  sessions.set(session.id, { session, lastTouchedAt: now });
}

/** 取活动会话；不存在或已过期返回 undefined（过期则一并清除）。 */
export function getSession(
  id: string,
  now: number = Date.now(),
): DialogueSession | undefined {
  const stored = sessions.get(id);
  if (!stored) return undefined;
  if (isExpired(stored, now)) {
    sessions.delete(id);
    return undefined;
  }
  return stored.session;
}

/** 刷新会话活动时间（每次 say 后调用）。无此会话则无操作。 */
export function touchSession(id: string, now: number = Date.now()): void {
  const stored = sessions.get(id);
  if (stored) stored.lastTouchedAt = now;
}

/** 删除一个会话（end 收尾时调用；幂等）。 */
export function deleteSession(id: string): void {
  sessions.delete(id);
}

/** 清空所有活动会话（switchWorld 换世界、测试隔离）。 */
export function clearAllSessions(): void {
  sessions.clear();
}

/** 当前活动会话数（诊断 / 测试断言用）。 */
export function activeSessionCount(): number {
  return sessions.size;
}
