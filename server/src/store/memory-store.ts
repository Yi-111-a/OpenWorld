import { getDb } from "./db.js";
import type { MemoryEntry, MemoryType } from "../types/index.js";

function rowToMemory(row: any): MemoryEntry {
  return {
    id: row.id,
    characterId: row.character_id,
    type: row.type as MemoryType,
    content: row.content,
    gameDay: row.game_day,
    gameTick: row.game_tick,
    importance: row.importance,
    emotionalValence: row.emotional_valence,
    emotionalIntensity: row.emotional_intensity,
    relatedCharacters: JSON.parse(row.related_characters),
    relatedLocation: row.related_location,
    relatedObjects: JSON.parse(row.related_objects),
    tags: JSON.parse(row.tags),
    decayFactor: row.decay_factor,
    accessCount: row.access_count,
    isLongTerm: row.is_long_term === 1,
    embedding: row.embedding ? JSON.parse(row.embedding) : undefined,
    // WX-GOSSIP-REQ-002：旧行这三列为 NULL（缺列迁移后默认值）→ 映射为 undefined，向后兼容。
    sourceCharacterId: row.source_character_id ?? undefined,
    viaCharacterId: row.via_character_id ?? undefined,
    generation: row.generation === null || row.generation === undefined ? undefined : row.generation,
  };
}

const INSERT_SQL = `INSERT INTO memories
  (id, character_id, type, content, game_day, game_tick, importance,
   emotional_valence, emotional_intensity, related_characters, related_location,
   related_objects, tags, decay_factor, access_count, is_long_term, embedding,
   source_character_id, via_character_id, generation)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

function memoryToParams(m: MemoryEntry): unknown[] {
  return [
    m.id,
    m.characterId,
    m.type,
    m.content,
    m.gameDay,
    m.gameTick,
    m.importance,
    m.emotionalValence,
    m.emotionalIntensity,
    JSON.stringify(m.relatedCharacters),
    m.relatedLocation,
    JSON.stringify(m.relatedObjects),
    JSON.stringify(m.tags),
    m.decayFactor,
    m.accessCount,
    m.isLongTerm ? 1 : 0,
    m.embedding ? JSON.stringify(m.embedding) : null,
    m.sourceCharacterId ?? null,
    m.viaCharacterId ?? null,
    m.generation === undefined ? null : m.generation,
  ];
}

export function insertMemory(memory: MemoryEntry): void {
  getDb().prepare(INSERT_SQL).run(...memoryToParams(memory));
}

export function hasMemory(
  characterId: string,
  type: MemoryType,
  content: string,
  gameDay: number,
  gameTick: number,
): boolean {
  const row = getDb()
    .prepare(
      `SELECT 1
       FROM memories
       WHERE character_id = ?
         AND type = ?
         AND content = ?
         AND game_day = ?
         AND game_tick = ?
       LIMIT 1`,
    )
    .get(characterId, type, content, gameDay, gameTick);
  return Boolean(row);
}

export function insertMemories(memories: MemoryEntry[]): void {
  const db = getDb();
  const stmt = db.prepare(INSERT_SQL);
  db.transaction((mems: MemoryEntry[]) => {
    for (const m of mems) stmt.run(...memoryToParams(m));
  })(memories);
}

export interface MemoryQueryOptions {
  limit?: number;
  isLongTerm?: boolean;
  minImportance?: number;
  types?: MemoryType[];
  tags?: string[];
}

export function getMemoriesByCharacter(
  charId: string,
  options?: MemoryQueryOptions,
): MemoryEntry[] {
  const conds: string[] = ["character_id = ?"];
  const params: unknown[] = [charId];

  if (options?.isLongTerm !== undefined) {
    conds.push("is_long_term = ?");
    params.push(options.isLongTerm ? 1 : 0);
  }
  if (options?.minImportance !== undefined) {
    conds.push("importance >= ?");
    params.push(options.minImportance);
  }
  if (options?.types && options.types.length > 0) {
    const placeholders = options.types.map(() => "?").join(", ");
    conds.push(`type IN (${placeholders})`);
    params.push(...options.types);
  }

  let sql = `SELECT * FROM memories WHERE ${conds.join(" AND ")} ORDER BY game_day DESC, game_tick DESC`;

  if (options?.limit !== undefined) {
    sql += " LIMIT ?";
    params.push(options.limit);
  }

  let results = (getDb().prepare(sql).all(...params) as any[]).map(rowToMemory);

  if (options?.tags && options.tags.length > 0) {
    results = results.filter((m) =>
      options.tags!.some((t) => m.tags.includes(t)),
    );
  }

  return results;
}

export function getMemory(id: string): MemoryEntry {
  const row = getDb()
    .prepare("SELECT * FROM memories WHERE id = ?")
    .get(id) as any;
  if (!row) throw new Error(`Memory not found: ${id}`);
  return rowToMemory(row);
}

export function updateMemory(id: string, patch: Partial<MemoryEntry>): void {
  const sets: string[] = [];
  const params: unknown[] = [];

  if (patch.importance !== undefined) {
    sets.push("importance = ?");
    params.push(patch.importance);
  }
  if (patch.accessCount !== undefined) {
    sets.push("access_count = ?");
    params.push(patch.accessCount);
  }
  if (patch.isLongTerm !== undefined) {
    sets.push("is_long_term = ?");
    params.push(patch.isLongTerm ? 1 : 0);
  }
  if (patch.decayFactor !== undefined) {
    sets.push("decay_factor = ?");
    params.push(patch.decayFactor);
  }
  if (patch.tags !== undefined) {
    sets.push("tags = ?");
    params.push(JSON.stringify(patch.tags));
  }
  if (patch.content !== undefined) {
    sets.push("content = ?");
    params.push(patch.content);
  }
  if (patch.emotionalValence !== undefined) {
    sets.push("emotional_valence = ?");
    params.push(patch.emotionalValence);
  }
  if (patch.emotionalIntensity !== undefined) {
    sets.push("emotional_intensity = ?");
    params.push(patch.emotionalIntensity);
  }
  if ("embedding" in patch) {
    sets.push("embedding = ?");
    params.push(patch.embedding ? JSON.stringify(patch.embedding) : null);
  }
  if ("sourceCharacterId" in patch) {
    sets.push("source_character_id = ?");
    params.push(patch.sourceCharacterId ?? null);
  }
  if ("viaCharacterId" in patch) {
    sets.push("via_character_id = ?");
    params.push(patch.viaCharacterId ?? null);
  }
  if ("generation" in patch) {
    sets.push("generation = ?");
    params.push(patch.generation === undefined ? null : patch.generation);
  }

  if (sets.length === 0) return;

  params.push(id);
  getDb()
    .prepare(`UPDATE memories SET ${sets.join(", ")} WHERE id = ?`)
    .run(...params);
}

export function deleteMemory(id: string): void {
  getDb().prepare("DELETE FROM memories WHERE id = ?").run(id);
}

export function countMemoriesByTag(charId: string, tag: string): number {
  const memories = getMemoriesByCharacter(charId);
  return memories.filter((m) => m.tags.includes(tag)).length;
}

/**
 * WX-GOSSIP-REQ-005 — 跨全部角色按 tag 精确匹配检索记忆（扩散度量端点用）。
 * SQLite 的 tags 列是 JSON 字符串，无法用 SQL 层面精确匹配数组元素，故先用 LIKE 粗筛
 * （减少反序列化量），再在应用层用 JSON.parse 后的数组做精确 `includes` 判定。
 * 返回按 game_day ASC, game_tick ASC 排序（扩散曲线按时间推导需要的顺序）。
 */
export function getMemoriesByTag(tag: string): MemoryEntry[] {
  const rows = getDb()
    .prepare(
      `SELECT * FROM memories WHERE tags LIKE ? ORDER BY game_day ASC, game_tick ASC`,
    )
    .all(`%${tag}%`) as any[];
  return rows
    .map(rowToMemory)
    .filter((m) => m.tags.includes(tag));
}
