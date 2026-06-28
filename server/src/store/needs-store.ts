// server/src/store/needs-store.ts
// 玩家数值与需求持久层（Phase 4 / WX-NEED-REQ-001）。生命值/体力按角色落库，重启恢复。

import { getDb } from "./db.js";
import type { NeedsRow } from "../core/needs.js";

/** 仅在缺省时播种（已存在则不动 → 重启恢复运行期值）。 */
export function seedNeeds(characterId: string, hp: number, stamina: number, tick: number): void {
  getDb()
    .prepare(`INSERT OR IGNORE INTO character_needs (character_id, hp, stamina, updated_tick) VALUES (?, ?, ?, ?)`)
    .run(characterId, hp, stamina, Math.trunc(tick));
}

/** 读原始行（未结算衰减）；不存在返回 null。 */
export function getNeedsRow(characterId: string): NeedsRow | null {
  const row = getDb()
    .prepare(`SELECT hp, stamina, updated_tick FROM character_needs WHERE character_id = ?`)
    .get(characterId) as { hp: number; stamina: number; updated_tick: number } | undefined;
  if (!row) return null;
  return { hp: row.hp, stamina: row.stamina, updatedTick: row.updated_tick };
}

/** 写入已结算的数值 + 更新结算时刻（updated_tick）。 */
export function setNeeds(characterId: string, hp: number, stamina: number, tick: number): void {
  getDb()
    .prepare(
      `INSERT INTO character_needs (character_id, hp, stamina, updated_tick) VALUES (?, ?, ?, ?)
       ON CONFLICT(character_id) DO UPDATE SET hp = excluded.hp, stamina = excluded.stamina, updated_tick = excluded.updated_tick`,
    )
    .run(characterId, Math.trunc(hp), Math.trunc(stamina), Math.trunc(tick));
}
