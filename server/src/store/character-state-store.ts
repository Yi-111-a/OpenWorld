import { getDb } from "./db.js";
import type { CharacterState } from "../types/index.js";

function rowToState(row: any): CharacterState {
  return {
    characterId: row.character_id,
    location: row.location,
    mapId: row.map_id ?? null,
    mainAreaPointId: row.main_area_point_id ?? null,
    currentAction: row.current_action ?? null,
    currentActionTarget: row.current_action_target ?? null,
    actionStartTick: row.action_start_tick,
    actionEndTick: row.action_end_tick,
    emotionValence: row.emotion_valence,
    emotionArousal: row.emotion_arousal,
    curiosity: row.curiosity,
    dailyPlan: row.daily_plan ?? null,
    planActivityLabel: row.plan_activity_label ?? null,
  };
}

export function initCharacterState(state: CharacterState): void {
  getDb()
    .prepare(
      `INSERT OR IGNORE INTO character_states
       (character_id, location, map_id, main_area_point_id, current_action, current_action_target,
        action_start_tick, action_end_tick, emotion_valence, emotion_arousal,
        curiosity, daily_plan)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      state.characterId,
      state.location,
      state.mapId ?? null,
      state.mainAreaPointId,
      state.currentAction,
      state.currentActionTarget,
      state.actionStartTick,
      state.actionEndTick,
      state.emotionValence,
      state.emotionArousal,
      state.curiosity,
      state.dailyPlan,
    );
}

export function getCharacterState(id: string): CharacterState {
  const row = getDb()
    .prepare("SELECT * FROM character_states WHERE character_id = ?")
    .get(id) as any;
  if (!row) throw new Error(`Character state not found: ${id}`);
  return rowToState(row);
}

export function getAllCharacterStates(): CharacterState[] {
  return (getDb().prepare("SELECT * FROM character_states").all() as any[]).map(rowToState);
}

export function updateCharacterState(id: string, patch: Partial<CharacterState>): void {
  const sets: string[] = [];
  const params: unknown[] = [];

  if (patch.location !== undefined) {
    sets.push("location = ?");
    params.push(patch.location);
  }
  if (patch.mapId !== undefined) {
    sets.push("map_id = ?");
    params.push(patch.mapId);
  }
  if (patch.mainAreaPointId !== undefined) {
    sets.push("main_area_point_id = ?");
    params.push(patch.mainAreaPointId);
  }
  if (patch.currentAction !== undefined) {
    sets.push("current_action = ?");
    params.push(patch.currentAction);
  }
  if (patch.currentActionTarget !== undefined) {
    sets.push("current_action_target = ?");
    params.push(patch.currentActionTarget);
  }
  if (patch.actionStartTick !== undefined) {
    sets.push("action_start_tick = ?");
    params.push(patch.actionStartTick);
  }
  if (patch.actionEndTick !== undefined) {
    sets.push("action_end_tick = ?");
    params.push(patch.actionEndTick);
  }
  if (patch.emotionValence !== undefined) {
    sets.push("emotion_valence = ?");
    params.push(patch.emotionValence);
  }
  if (patch.emotionArousal !== undefined) {
    sets.push("emotion_arousal = ?");
    params.push(patch.emotionArousal);
  }
  if (patch.curiosity !== undefined) {
    sets.push("curiosity = ?");
    params.push(patch.curiosity);
  }
  if (patch.dailyPlan !== undefined) {
    sets.push("daily_plan = ?");
    params.push(patch.dailyPlan);
  }
  if (patch.planActivityLabel !== undefined) {
    sets.push("plan_activity_label = ?");
    params.push(patch.planActivityLabel);
  }

  if (sets.length === 0) return;

  sets.push("updated_at = datetime('now')");
  params.push(id);

  getDb()
    .prepare(`UPDATE character_states SET ${sets.join(", ")} WHERE character_id = ?`)
    .run(...params);
}

export function getCharactersByLocation(locationId: string): CharacterState[] {
  return (
    getDb()
      .prepare("SELECT * FROM character_states WHERE location = ?")
      .all(locationId) as any[]
  ).map(rowToState);
}

// ---- 多地图归属（WX-MAP-REQ-004）----

/** 设置某角色所属图（跨图 travel 时调用，权威落库）。 */
export function setCharacterMapId(characterId: string, mapId: string | null): void {
  getDb()
    .prepare(`UPDATE character_states SET map_id = ?, updated_at = datetime('now') WHERE character_id = ?`)
    .run(mapId, characterId);
}

/** 读取某角色所属图（未设置 → null，单图世界即如此）。 */
export function getCharacterMapId(characterId: string): string | null {
  const row = getDb()
    .prepare(`SELECT map_id FROM character_states WHERE character_id = ?`)
    .get(characterId) as { map_id: string | null } | undefined;
  return row?.map_id ?? null;
}

/** 列出某图内的角色 id（map_id 相等）。 */
export function getCharacterIdsByMap(mapId: string | null): string[] {
  const rows =
    mapId == null
      ? (getDb().prepare(`SELECT character_id FROM character_states WHERE map_id IS NULL`).all() as { character_id: string }[])
      : (getDb().prepare(`SELECT character_id FROM character_states WHERE map_id = ?`).all(mapId) as { character_id: string }[]);
  return rows.map((r) => r.character_id);
}

// ---- 玩家控制层（WX-MOVE-REQ-001）----
// controlled_by 是被控角色的权威标记。列在旧库可能不存在，这里幂等补列
// （与 db.ts 既有 ALTER 迁移同模式；正式像素坐标迁移见 TASK-P1-002）。

let controlColumnEnsured = false;
function ensureControlColumn(): void {
  if (controlColumnEnsured) return;
  const has = getDb()
    .prepare(`PRAGMA table_info(character_states)`)
    .all()
    .some((col: any) => col.name === "controlled_by");
  if (!has) {
    getDb().exec(
      `ALTER TABLE character_states ADD COLUMN controlled_by TEXT DEFAULT NULL`,
    );
  }
  controlColumnEnsured = true;
}

/** 设置/清除某角色的被控标记（controllerId 传 null 表示释放）。 */
export function setControlledBy(characterId: string, controllerId: string | null): void {
  ensureControlColumn();
  getDb()
    .prepare(
      `UPDATE character_states SET controlled_by = ?, updated_at = datetime('now') WHERE character_id = ?`,
    )
    .run(controllerId, characterId);
}

/** 读取某角色的被控者（无则 null）。 */
export function getControlledBy(characterId: string): string | null {
  ensureControlColumn();
  const row = getDb()
    .prepare(`SELECT controlled_by FROM character_states WHERE character_id = ?`)
    .get(characterId) as { controlled_by: string | null } | undefined;
  return row?.controlled_by ?? null;
}

/** 清除所有被控标记（MVP 同一时刻最多一个被控角色时用于接管前复位）。 */
export function clearAllControlled(): void {
  ensureControlColumn();
  getDb()
    .prepare(
      `UPDATE character_states SET controlled_by = NULL, updated_at = datetime('now') WHERE controlled_by IS NOT NULL`,
    )
    .run();
}

/** 列出当前所有被控角色 id。 */
export function listControlledCharacterIds(): string[] {
  ensureControlColumn();
  return (
    getDb()
      .prepare(`SELECT character_id FROM character_states WHERE controlled_by IS NOT NULL`)
      .all() as { character_id: string }[]
  ).map((r) => r.character_id);
}

// 仅供测试：复位「列已确保」缓存，使新 DB（如内存库）会重新补列。
export function __resetControlColumnCacheForTests(): void {
  controlColumnEnsured = false;
}

// ---- 被控角色像素坐标（WX-MOVE-REQ-004）----
// x,y 为整数像素，权威位置由服务端在 walkable+边界校验后落库（见 api/routes/move-self.ts）。

export interface PixelPosition {
  x: number;
  y: number;
}

/** 写入被控角色的权威像素坐标（应在校验通过后调用）。 */
export function setCharacterPosition(characterId: string, x: number, y: number): void {
  getDb()
    .prepare(
      `UPDATE character_states SET x = ?, y = ?, updated_at = datetime('now') WHERE character_id = ?`,
    )
    .run(Math.trunc(x), Math.trunc(y), characterId);
}

/** 读取被控角色的像素坐标；从未设置过则返回 null。 */
export function getCharacterPosition(characterId: string): PixelPosition | null {
  const row = getDb()
    .prepare(`SELECT x, y FROM character_states WHERE character_id = ?`)
    .get(characterId) as { x: number | null; y: number | null } | undefined;
  if (!row || row.x === null || row.y === null) return null;
  return { x: row.x, y: row.y };
}
