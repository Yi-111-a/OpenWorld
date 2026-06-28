// server/src/store/reputation-store.ts
// 声望持久层（Phase 8 / WX-REP-REQ-002）。reputation 表的权威读写，均为同步 better-sqlite3 调用。
// 声望累积的"原子事务"在命令路径（routes/economy.ts、quest-service.ts）用 db.transaction 串起；
// 本层只读写表，不依赖 LLM 层（守 sec-audit 静态扫描）。纯规则（钳制/层级）在 core/reputation.ts。

import { getDb } from "./db.js";
import { clampReputation } from "../core/reputation.js";
import type { GameTime } from "../types/index.js";

export interface ReputationRow {
  holderId: string;
  towardId: string;
  score: number;
}

/** (holder 对 toward) 的当前声望；无记录读为 0（陌生=中性）。 */
export function getReputation(holderId: string, towardId: string): number {
  const row = getDb()
    .prepare(`SELECT score FROM reputation WHERE holder_id = ? AND toward_id = ?`)
    .get(holderId, towardId) as { score: number } | undefined;
  return row?.score ?? 0;
}

/** 所有"对 towardId"持有声望的记录（holder → score）。 */
export function getReputationsToward(towardId: string): ReputationRow[] {
  return (
    getDb()
      .prepare(`SELECT holder_id, toward_id, score FROM reputation WHERE toward_id = ? ORDER BY holder_id`)
      .all(towardId) as Array<{ holder_id: string; toward_id: string; score: number }>
  ).map((r) => ({ holderId: r.holder_id, towardId: r.toward_id, score: r.score }));
}

/** holderId 持有的所有声望记录（toward → score）。 */
export function getReputationsHeldBy(holderId: string): ReputationRow[] {
  return (
    getDb()
      .prepare(`SELECT holder_id, toward_id, score FROM reputation WHERE holder_id = ? ORDER BY toward_id`)
      .all(holderId) as Array<{ holder_id: string; toward_id: string; score: number }>
  ).map((r) => ({ holderId: r.holder_id, towardId: r.toward_id, score: r.score }));
}

/** 直接设定声望（钳制后落库）。主要供测试与初始化；运行期累积用 bumpReputation。 */
export function setReputation(holderId: string, towardId: string, score: number, time?: GameTime): void {
  const value = clampReputation(score);
  getDb()
    .prepare(
      `INSERT INTO reputation (holder_id, toward_id, score, updated_day, updated_tick, updated_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(holder_id, toward_id) DO UPDATE SET
         score = excluded.score, updated_day = excluded.updated_day,
         updated_tick = excluded.updated_tick, updated_at = datetime('now')`,
    )
    .run(holderId, towardId, value, time?.day ?? null, time?.tick ?? null);
}

/**
 * 累积声望：newScore = clamp(old + delta)。读-加-钳-写，返回写入后的新分值。
 * 在调用方的 db.transaction 内执行即参与原子性（同步 better-sqlite3）。
 */
export function bumpReputation(holderId: string, towardId: string, delta: number, time?: GameTime): number {
  const next = clampReputation(getReputation(holderId, towardId) + delta);
  setReputation(holderId, towardId, next, time);
  return next;
}
