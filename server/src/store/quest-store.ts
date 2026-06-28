// server/src/store/quest-store.ts — Phase 7 任务持久层（WX-QUEST-REQ-002）。
// quests / quest_progress 的权威读写（同步 better-sqlite3）；接取/完成的原子事务在 api/routes/quests.ts 串起本层写操作。

import { getDb } from "./db.js";
import type { QuestRecord, QuestProgress, QuestStatus, QuestRewardItem } from "../types/quest.js";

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
  };
}

/** 插入任务（已存在则不动 → 幂等播种、重启恢复）。 */
export function insertQuestIfAbsent(q: QuestRecord): void {
  getDb()
    .prepare(
      `INSERT OR IGNORE INTO quests
       (id, giver_id, type, item_name, target_id, title, description, reward_gold, reward_items, memory_source_id, created_day, created_tick)
       VALUES (@id, @giverId, @type, @itemName, @targetId, @title, @description, @rewardGold, @rewardItems, @memorySourceId, @createdDay, @createdTick)`,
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
    });
}

export function getQuest(id: string): QuestRecord | null {
  const row = getDb().prepare(`SELECT * FROM quests WHERE id = ?`).get(id) as QuestRow | undefined;
  return row ? rowToQuest(row) : null;
}

export function listAllQuests(): QuestRecord[] {
  return (getDb().prepare(`SELECT * FROM quests`).all() as QuestRow[]).map(rowToQuest);
}

export function listQuestsByGivers(giverIds: string[]): QuestRecord[] {
  if (giverIds.length === 0) return [];
  const placeholders = giverIds.map(() => "?").join(",");
  return (getDb().prepare(`SELECT * FROM quests WHERE giver_id IN (${placeholders})`).all(...giverIds) as QuestRow[]).map(rowToQuest);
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
  const row = getDb()
    .prepare(`SELECT * FROM quest_progress WHERE quest_id = ? AND receiver_id = ?`)
    .get(questId, receiverId) as ProgressRow | undefined;
  return row ? rowToProgress(row) : null;
}

export function listProgressForReceiver(receiverId: string): QuestProgress[] {
  return (getDb().prepare(`SELECT * FROM quest_progress WHERE receiver_id = ?`).all(receiverId) as ProgressRow[]).map(rowToProgress);
}

/** 标记接取（offered → accepted）。 */
export function markAccepted(questId: string, receiverId: string, day: number, tick: number): void {
  getDb()
    .prepare(
      `INSERT INTO quest_progress (quest_id, receiver_id, status, accepted_day, accepted_tick)
       VALUES (?, ?, 'accepted', ?, ?)
       ON CONFLICT(quest_id, receiver_id) DO UPDATE SET status='accepted', accepted_day=excluded.accepted_day, accepted_tick=excluded.accepted_tick`,
    )
    .run(questId, receiverId, day, tick);
}

/** 标记完成（accepted → completed）。 */
export function markCompleted(questId: string, receiverId: string, day: number, tick: number): void {
  getDb()
    .prepare(`UPDATE quest_progress SET status='completed', completed_day=?, completed_tick=? WHERE quest_id=? AND receiver_id=?`)
    .run(day, tick, questId, receiverId);
}
