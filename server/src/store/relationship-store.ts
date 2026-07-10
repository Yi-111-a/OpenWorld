// server/src/store/relationship-store.ts
// 活小镇第二步·关系持久层（WX-REL-REQ-001 / spec/020）。relationships 表的权威读写，
// 均为同步 better-sqlite3 调用。累积的"原子事务"在 relationship-listener.ts 的派生编排里
// 完成；本层只读写表，不依赖 LLM 层。纯规则（钳制/状态机）在 core/relationship.ts。

import fs from "node:fs";
import path from "node:path";
import { getDb } from "./db.js";
import { clampAffinity, clampFamiliarity } from "../core/relationship.js";
import type { GameTime } from "../types/index.js";

export interface RelationshipRow {
  fromId: string;
  toId: string;
  affinity: number;
  familiarity: number;
  label: string;
  labelIsFixed: boolean;
  dailyKey: string | null;
  dailyAffinityUsed: number;
  dailyFamiliarityUsed: number;
}

interface RelationshipDbRow {
  from_id: string;
  to_id: string;
  affinity: number;
  familiarity: number;
  label: string;
  label_is_fixed: number;
  daily_key: string | null;
  daily_affinity_used: number;
  daily_familiarity_used: number;
}

function rowFromDb(r: RelationshipDbRow): RelationshipRow {
  return {
    fromId: r.from_id,
    toId: r.to_id,
    affinity: r.affinity,
    familiarity: r.familiarity,
    label: r.label,
    labelIsFixed: !!r.label_is_fixed,
    dailyKey: r.daily_key,
    dailyAffinityUsed: r.daily_affinity_used,
    dailyFamiliarityUsed: r.daily_familiarity_used,
  };
}

const DEFAULT_ROW = (fromId: string, toId: string): RelationshipRow => ({
  fromId,
  toId,
  affinity: 0,
  familiarity: 0,
  label: "陌生人",
  labelIsFixed: false,
  dailyKey: null,
  dailyAffinityUsed: 0,
  dailyFamiliarityUsed: 0,
});

/** (fromId 对 toId) 的当前关系；无记录读为陌生人中性缺省。 */
export function getRelationship(fromId: string, toId: string): RelationshipRow {
  const row = getDb()
    .prepare(`SELECT * FROM relationships WHERE from_id = ? AND to_id = ?`)
    .get(fromId, toId) as RelationshipDbRow | undefined;
  return row ? rowFromDb(row) : DEFAULT_ROW(fromId, toId);
}

/** 全量边（按 from_id, to_id 字典序）。 */
export function getAllRelationships(): RelationshipRow[] {
  return (
    getDb().prepare(`SELECT * FROM relationships ORDER BY from_id, to_id`).all() as RelationshipDbRow[]
  ).map(rowFromDb);
}

/** fromId 持有的所有关系记录（to → row）。 */
export function getRelationshipsFrom(fromId: string): RelationshipRow[] {
  return (
    getDb()
      .prepare(`SELECT * FROM relationships WHERE from_id = ? ORDER BY to_id`)
      .all(fromId) as RelationshipDbRow[]
  ).map(rowFromDb);
}

/** 所有"对 toId"持有关系的记录（from → row）。 */
export function getRelationshipsTo(toId: string): RelationshipRow[] {
  return (
    getDb()
      .prepare(`SELECT * FROM relationships WHERE to_id = ? ORDER BY from_id`)
      .all(toId) as RelationshipDbRow[]
  ).map(rowFromDb);
}

/** 直接写入完整行（钳制后落库）。主要供 seed / 测试；运行期累积用 bumpRelationship。 */
export function upsertRelationship(row: RelationshipRow, time?: GameTime): void {
  const affinity = clampAffinity(row.affinity);
  const familiarity = clampFamiliarity(row.familiarity);
  getDb()
    .prepare(
      `INSERT INTO relationships
         (from_id, to_id, affinity, familiarity, label, label_is_fixed, daily_key, daily_affinity_used, daily_familiarity_used, updated_day, updated_tick, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(from_id, to_id) DO UPDATE SET
         affinity = excluded.affinity,
         familiarity = excluded.familiarity,
         label = excluded.label,
         label_is_fixed = excluded.label_is_fixed,
         daily_key = excluded.daily_key,
         daily_affinity_used = excluded.daily_affinity_used,
         daily_familiarity_used = excluded.daily_familiarity_used,
         updated_day = excluded.updated_day,
         updated_tick = excluded.updated_tick,
         updated_at = datetime('now')`,
    )
    .run(
      row.fromId,
      row.toId,
      affinity,
      familiarity,
      row.label,
      row.labelIsFixed ? 1 : 0,
      row.dailyKey,
      row.dailyAffinityUsed,
      row.dailyFamiliarityUsed,
      time?.day ?? null,
      time?.tick ?? null,
    );
}

export interface BumpRelationshipParams {
  fromId: string;
  toId: string;
  affinityDelta: number;
  familiarityDelta: number;
  /** 每日封顶窗口 key（如 "day:3"）；未提供则不做每日封顶记账（用于非正向来源如 combat_attack）。 */
  dailyKey?: string;
  time?: GameTime;
}

/**
 * 累积关系数值：读-加-钳-写，返回写入后的新行。若目标行 `labelIsFixed`，本函数仍更新数值
 * （标签恒定与数值浮动是正交的——见 spec/020 §1）。
 * `dailyKey` 变化（跨日）会重置该对的每日已用额度。
 */
export function bumpRelationship(params: BumpRelationshipParams): RelationshipRow {
  const { fromId, toId, affinityDelta, familiarityDelta, dailyKey, time } = params;
  const current = getRelationship(fromId, toId);

  const dailyReset = dailyKey !== undefined && current.dailyKey !== dailyKey;
  const nextDailyAffinityUsed = dailyReset ? 0 : current.dailyAffinityUsed;
  const nextDailyFamiliarityUsed = dailyReset ? 0 : current.dailyFamiliarityUsed;

  const nextAffinity = clampAffinity(current.affinity + affinityDelta);
  const nextFamiliarity = clampFamiliarity(current.familiarity + familiarityDelta, current.familiarity);

  const nextRow: RelationshipRow = {
    fromId,
    toId,
    affinity: nextAffinity,
    familiarity: nextFamiliarity,
    label: current.label,
    labelIsFixed: current.labelIsFixed,
    dailyKey: dailyKey ?? current.dailyKey,
    dailyAffinityUsed: dailyKey !== undefined ? nextDailyAffinityUsed + Math.max(0, affinityDelta) : current.dailyAffinityUsed,
    dailyFamiliarityUsed:
      dailyKey !== undefined ? nextDailyFamiliarityUsed + Math.max(0, familiarityDelta) : current.dailyFamiliarityUsed,
  };
  upsertRelationship(nextRow, time);
  return nextRow;
}

/** 更新标签（数值不变）。 */
export function setLabel(fromId: string, toId: string, label: string, time?: GameTime): void {
  const current = getRelationship(fromId, toId);
  upsertRelationship({ ...current, label }, time);
}

// ---------------------------------------------------------------------------
// 水位线 + 去重集（WX-REL-REQ-003，供 relationship-listener.ts 使用）。
// ---------------------------------------------------------------------------

/** 已处理到 events 表的最大 rowid（缺行=0，即"从头开始"）。 */
export function getWatermark(): number {
  const row = getDb().prepare(`SELECT last_rowid FROM relationship_watermark WHERE id = 1`).get() as
    | { last_rowid: number }
    | undefined;
  return row?.last_rowid ?? 0;
}

export function setWatermark(rowid: number): void {
  getDb()
    .prepare(
      `INSERT INTO relationship_watermark (id, last_rowid) VALUES (1, ?)
       ON CONFLICT(id) DO UPDATE SET last_rowid = excluded.last_rowid`,
    )
    .run(rowid);
}

export function isEventProcessed(eventId: string): boolean {
  const row = getDb().prepare(`SELECT 1 FROM relationship_processed_events WHERE event_id = ?`).get(eventId);
  return !!row;
}

export function markEventProcessed(eventId: string): void {
  getDb()
    .prepare(`INSERT OR IGNORE INTO relationship_processed_events (event_id) VALUES (?)`)
    .run(eventId);
}

// ---------------------------------------------------------------------------
// 出生自带关系（WX-REL-REQ-004，<worldDir>/config/relationships.json）。
// ---------------------------------------------------------------------------

export interface SeedRelationshipEntry {
  fromId: string;
  toId: string;
  label: string;
  fixed?: boolean;
  affinity?: number;
  familiarity?: number;
}

function relationshipsConfigPath(worldDir: string): string {
  return path.join(worldDir, "config", "relationships.json");
}

/** 解析 `<worldDir>/config/relationships.json`；缺文件/解析失败 → 空数组，不抛。 */
export function loadRelationshipSeed(worldDir: string | null | undefined): SeedRelationshipEntry[] {
  if (!worldDir) return [];
  const filePath = relationshipsConfigPath(worldDir);
  if (!fs.existsSync(filePath)) return [];
  try {
    const raw = fs.readFileSync(filePath, "utf-8");
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((e): e is Record<string, unknown> => !!e && typeof e === "object")
      .map((e) => ({
        fromId: String(e.fromId ?? ""),
        toId: String(e.toId ?? ""),
        label: typeof e.label === "string" && e.label.trim() ? e.label.trim() : "熟人",
        fixed: e.fixed === true,
        affinity: typeof e.affinity === "number" ? e.affinity : 0,
        familiarity: typeof e.familiarity === "number" ? e.familiarity : 0,
      }))
      .filter((e) => e.fromId && e.toId);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(
      `[relationship-store] failed to parse ${filePath}, skipping seed:`,
      err instanceof Error ? err.message : String(err),
    );
    return [];
  }
}

// ---------------------------------------------------------------------------
// 运行时新增角色·关系播种（WX-ADDCHAR-REQ-002，spec/032 §2）。
// ---------------------------------------------------------------------------

/**
 * 检查 (fromId,toId) 方向是否已有关系行（不判定其数值/标签，只判定"存在与否"）。
 */
function hasRelationshipRow(fromId: string, toId: string): boolean {
  const row = getDb()
    .prepare(`SELECT 1 FROM relationships WHERE from_id = ? AND to_id = ?`)
    .get(fromId, toId);
  return !!row;
}

/**
 * WX-ADDCHAR-REQ-002 — 新角色与每一个既有角色之间双向播种"陌生人"（affinity/familiarity
 * 均为 0，label 不固定）中性关系行，避免关系图/冷却计算遇到"某一方没有关系记录"的未定义行为
 * （spec/032 背景红线："不产生孤立数据"）。幂等：某个方向已有记录（无论数值如何，哪怕是
 * 已被事件累积过的行）就跳过那个方向，不覆盖。`existingIds` 里出现 `newId` 自身会被跳过
 * （不给自己建关系）。
 */
export function seedNeutralRelationships(newId: string, existingIds: string[]): void {
  for (const otherId of existingIds) {
    if (otherId === newId) continue;

    if (!hasRelationshipRow(newId, otherId)) {
      upsertRelationship(DEFAULT_ROW(newId, otherId));
    }
    if (!hasRelationshipRow(otherId, newId)) {
      upsertRelationship(DEFAULT_ROW(otherId, newId));
    }
  }
}

/**
 * WX-REL-REQ-004 — 幂等播种：对每条种子记录，若 (fromId,toId) 尚无记录则写入；
 * 已有记录（重启后或已被事件累积过）**不覆盖**（防止重复播种冲掉运行期累积）。
 */
export function seedFromWorldConfig(worldDir: string | null | undefined, time?: GameTime): number {
  const entries = loadRelationshipSeed(worldDir);
  let written = 0;
  for (const entry of entries) {
    const existing = getDb()
      .prepare(`SELECT 1 FROM relationships WHERE from_id = ? AND to_id = ?`)
      .get(entry.fromId, entry.toId);
    if (existing) continue;
    upsertRelationship(
      {
        fromId: entry.fromId,
        toId: entry.toId,
        affinity: entry.affinity ?? 0,
        familiarity: entry.familiarity ?? 0,
        label: entry.label,
        labelIsFixed: entry.fixed === true,
        dailyKey: null,
        dailyAffinityUsed: 0,
        dailyFamiliarityUsed: 0,
      },
      time,
    );
    written++;
  }
  return written;
}
