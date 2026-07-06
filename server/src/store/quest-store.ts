// server/src/store/quest-store.ts — Phase 7 任务持久层（WX-QUEST-REQ-002）。
// quests / quest_progress 的权威读写（同步 better-sqlite3）；接取/完成的原子事务在 api/routes/quests.ts 串起本层写操作。

import { getDb } from "./db.js";
import type { QuestRecord, QuestProgress, QuestStatus, QuestRewardItem, QuestAvailability } from "../types/quest.js";

// WX-QUEST-REQ-008 — quest_progress 的接取时刻列（accepted_day/accepted_tick）兼容迁移。
// 新库的 CREATE TABLE 已含这两列；旧库（早于本列引入）缺列时用 ALTER TABLE ADD COLUMN 兼容回填，
// 旧行 accepted_day 为 NULL → 规则视为"不超时"。幂等：每进程惰性执行一次（模仿 character-state-store 的列存在缓存模式）。
let acceptedColsEnsured = false;
function ensureAcceptedColumns(): void {
  if (acceptedColsEnsured) return;
  const db = getDb();
  const cols = db.prepare(`PRAGMA table_info(quest_progress)`).all() as { name: string }[];
  const has = (name: string) => cols.some((c) => c.name === name);
  if (!has("accepted_day")) db.exec(`ALTER TABLE quest_progress ADD COLUMN accepted_day INTEGER`);
  if (!has("accepted_tick")) db.exec(`ALTER TABLE quest_progress ADD COLUMN accepted_tick INTEGER`);
  acceptedColsEnsured = true;
}

/** 测试用：重置列存在缓存（切换 DB 后重新检测）。 */
export function __resetAcceptedColumnCacheForTests(): void {
  acceptedColsEnsured = false;
}

// WX-QUEST-REQ-010 — quests.availability 列兼容迁移（同上模式）。旧库缺列时补默认 'open'，
// 既有 quest 全部视为仍可接取（行为不变）。
let availabilityColEnsured = false;
function ensureAvailabilityColumn(): void {
  if (availabilityColEnsured) return;
  const db = getDb();
  const cols = db.prepare(`PRAGMA table_info(quests)`).all() as { name: string }[];
  if (!cols.some((c) => c.name === "availability")) {
    db.exec(`ALTER TABLE quests ADD COLUMN availability TEXT NOT NULL DEFAULT 'open'`);
  }
  availabilityColEnsured = true;
}

/** 测试用：重置列存在缓存（切换 DB 后重新检测）。 */
export function __resetAvailabilityColumnCacheForTests(): void {
  availabilityColEnsured = false;
}

// WX-QUEST-REQ-011 — quests.prerequisite_quest_id 列兼容迁移（同上模式）。旧库缺列时补默认
// NULL（=无前置），既有 quest 读出 prerequisiteQuestId 为 null、行为不变。
let prerequisiteColEnsured = false;
function ensurePrerequisiteColumn(): void {
  if (prerequisiteColEnsured) return;
  const db = getDb();
  const cols = db.prepare(`PRAGMA table_info(quests)`).all() as { name: string }[];
  if (!cols.some((c) => c.name === "prerequisite_quest_id")) {
    db.exec(`ALTER TABLE quests ADD COLUMN prerequisite_quest_id TEXT DEFAULT NULL`);
  }
  prerequisiteColEnsured = true;
}

/** 测试用：重置列存在缓存（切换 DB 后重新检测）。 */
export function __resetPrerequisiteColumnCacheForTests(): void {
  prerequisiteColEnsured = false;
}

interface QuestRow {
  id: string;
  giver_id: string;
  type: string;
  item_name: string | null;
  target_id: string | null;
  title: string;
  description: string;
  reward_gold: number;
  reward_items: string;
  memory_source_id: string | null;
  created_day: number;
  created_tick: number;
  availability?: string;
  prerequisite_quest_id?: string | null;
}

function rowToQuest(r: QuestRow): QuestRecord {
  let rewardItems: QuestRewardItem[] | undefined;
  try {
    const parsed = JSON.parse(r.reward_items || "[]");
    rewardItems = Array.isArray(parsed) && parsed.length ? parsed : undefined;
  } catch {
    rewardItems = undefined;
  }
  return {
    id: r.id,
    giverId: r.giver_id,
    type: r.type as QuestRecord["type"],
    itemName: r.item_name ?? undefined,
    targetId: r.target_id ?? undefined,
    title: r.title,
    description: r.description,
    rewardGold: r.reward_gold,
    rewardItems,
    memorySourceId: r.memory_source_id ?? "",
    createdDay: r.created_day,
    createdTick: r.created_tick,
    availability: (r.availability as QuestAvailability | undefined) ?? "open",
    prerequisiteQuestId: r.prerequisite_quest_id ?? null,
  };
}

/** 插入任务（已存在则不动 → 幂等播种、重启恢复）。 */
export function insertQuestIfAbsent(q: QuestRecord): void {
  ensureAvailabilityColumn();
  ensurePrerequisiteColumn();
  getDb()
    .prepare(
      `INSERT OR IGNORE INTO quests
       (id, giver_id, type, item_name, target_id, title, description, reward_gold, reward_items, memory_source_id, created_day, created_tick, prerequisite_quest_id)
       VALUES (@id, @giverId, @type, @itemName, @targetId, @title, @description, @rewardGold, @rewardItems, @memorySourceId, @createdDay, @createdTick, @prerequisiteQuestId)`,
    )
    .run({
      id: q.id,
      giverId: q.giverId,
      type: q.type,
      itemName: q.itemName ?? null,
      targetId: q.targetId ?? null,
      title: q.title,
      description: q.description,
      rewardGold: q.rewardGold,
      rewardItems: JSON.stringify(q.rewardItems ?? []),
      memorySourceId: q.memorySourceId ?? null,
      createdDay: q.createdDay,
      createdTick: q.createdTick,
      prerequisiteQuestId: q.prerequisiteQuestId ?? null,
    });
}

export function getQuest(id: string): QuestRecord | null {
  ensureAvailabilityColumn();
  ensurePrerequisiteColumn();
  const row = getDb().prepare(`SELECT * FROM quests WHERE id = ?`).get(id) as QuestRow | undefined;
  return row ? rowToQuest(row) : null;
}

export function listAllQuests(): QuestRecord[] {
  ensureAvailabilityColumn();
  ensurePrerequisiteColumn();
  return (getDb().prepare(`SELECT * FROM quests`).all() as QuestRow[]).map(rowToQuest);
}

export function listQuestsByGivers(giverIds: string[]): QuestRecord[] {
  if (giverIds.length === 0) return [];
  ensureAvailabilityColumn();
  ensurePrerequisiteColumn();
  const placeholders = giverIds.map(() => "?").join(",");
  return (getDb().prepare(`SELECT * FROM quests WHERE giver_id IN (${placeholders})`).all(...giverIds) as QuestRow[]).map(rowToQuest);
}

/**
 * WX-QUEST-REQ-010 — 把"创建已超 thresholdDays 天、且从未被任何人 accepted/completed"的
 * open 任务标记为 expired（幂等：已 expired 的不会被重复处理；已 accepted/completed 过的
 * 永不被本函数触碰，哪怕之后又被放弃回 offered）。返回本次新增标记为 expired 的数量。
 */
export function expireStaleOfferedQuests(currentDay: number, thresholdDays: number): number {
  ensureAvailabilityColumn();
  const cutoffDay = currentDay - thresholdDays;
  const result = getDb()
    .prepare(
      `UPDATE quests SET availability = 'expired'
       WHERE availability = 'open'
         AND created_day <= ?
         AND id NOT IN (SELECT quest_id FROM quest_progress WHERE status IN ('accepted', 'completed'))`,
    )
    .run(cutoffDay);
  return result.changes;
}

// ---- 进度（quest_progress）----

interface ProgressRow {
  quest_id: string;
  receiver_id: string;
  status: string;
  accepted_day: number | null;
  accepted_tick: number | null;
  completed_day: number | null;
  completed_tick: number | null;
}

function rowToProgress(r: ProgressRow): QuestProgress {
  return {
    questId: r.quest_id,
    receiverId: r.receiver_id,
    status: r.status as QuestStatus,
    acceptedDay: r.accepted_day,
    acceptedTick: r.accepted_tick,
    completedDay: r.completed_day,
    completedTick: r.completed_tick,
  };
}

/** 初始进度（offered）；已存在则不动（重启保持 accepted/completed）。 */
export function seedProgress(questId: string, receiverId: string): void {
  getDb()
    .prepare(`INSERT OR IGNORE INTO quest_progress (quest_id, receiver_id, status) VALUES (?, ?, 'offered')`)
    .run(questId, receiverId);
}

export function getProgress(questId: string, receiverId: string): QuestProgress | null {
  ensureAcceptedColumns();
  const row = getDb()
    .prepare(`SELECT * FROM quest_progress WHERE quest_id = ? AND receiver_id = ?`)
    .get(questId, receiverId) as ProgressRow | undefined;
  return row ? rowToProgress(row) : null;
}

export function listProgressForReceiver(receiverId: string): QuestProgress[] {
  return (getDb().prepare(`SELECT * FROM quest_progress WHERE receiver_id = ?`).all(receiverId) as ProgressRow[]).map(rowToProgress);
}

/** 标记接取（offered → accepted）。写入接取时刻（WX-QUEST-REQ-008 超时判定依据）。 */
export function markAccepted(questId: string, receiverId: string, day: number, tick: number): void {
  ensureAcceptedColumns();
  getDb()
    .prepare(
      `INSERT INTO quest_progress (quest_id, receiver_id, status, accepted_day, accepted_tick)
       VALUES (?, ?, 'accepted', ?, ?)
       ON CONFLICT(quest_id, receiver_id) DO UPDATE SET status='accepted', accepted_day=excluded.accepted_day, accepted_tick=excluded.accepted_tick`,
    )
    .run(questId, receiverId, day, tick);
}

/** WX-QUEST-REQ-008 — 放弃：回到 offered 并清空接取时刻（accepted → offered）。 */
export function markAbandoned(questId: string, receiverId: string): void {
  ensureAcceptedColumns();
  getDb()
    .prepare(
      `UPDATE quest_progress SET status='offered', accepted_day=NULL, accepted_tick=NULL WHERE quest_id=? AND receiver_id=?`,
    )
    .run(questId, receiverId);
}

/** 标记完成（accepted → completed）。 */
export function markCompleted(questId: string, receiverId: string, day: number, tick: number): void {
  getDb()
    .prepare(`UPDATE quest_progress SET status='completed', completed_day=?, completed_tick=? WHERE quest_id=? AND receiver_id=?`)
    .run(day, tick, questId, receiverId);
}
