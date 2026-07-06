// server/src/types/quest.ts — Phase 7 任务/目标类型（WX-QUEST-REQ-001/002）。

export type QuestType = "fetch" | "deliver" | "talk";
export type QuestStatus = "offered" | "accepted" | "completed" | "failed";

/**
 * WX-QUEST-REQ-010 — quest 记录本身（跨所有 receiver）的可用性："open"=可被新 receiver 接取，
 * "expired"=已过期下架（未被任何人 accepted/completed 且创建已超阈值天数）。与 QuestStatus（按
 * receiver 的进度）是两个正交概念：一条已 expired 的 quest 绝不会有 accepted/completed 的进度行
 * （过期判定本身就排除了这类 quest），已存在的 accepted/completed 进度永不因过期被回收。
 */
export type QuestAvailability = "open" | "expired";

/** 奖励物品（与经济系统 inventory_items 对齐：kind/name/qty）。 */
export interface QuestRewardItem {
  name: string;
  kind: string;
  qty: number;
}

/** 由记忆派生的任务草案（确定性、纯函数产物，未落库前形态）。 */
export interface QuestDraft {
  id: string;
  giverId: string;
  type: QuestType;
  /** fetch / deliver 的目标物品名。 */
  itemName?: string;
  /** deliver / talk 的目标角色 id。 */
  targetId?: string;
  /**
   * WX-QUEST-REQ-011 — 前置任务 id：非空时，该任务对某 receiver 在前置未 `completed` 前
   * 不可见、不可接（隐藏，而非可见但拒绝）。缺省 `undefined`/`null` = 无前置（向后兼容）。
   */
  prerequisiteQuestId?: string | null;
  title: string;
  description: string;
  rewardGold: number;
  rewardItems?: QuestRewardItem[];
  /** 触发该任务的记忆 id（可溯源）。 */
  memorySourceId: string;
}

/** 落库后的任务记录（quests 表）。 */
export interface QuestRecord extends QuestDraft {
  createdDay: number;
  createdTick: number;
  /** 缺省 "open"（向后兼容旧字面量/旧行）。 */
  availability?: QuestAvailability;
}

/** 任务进度（quest_progress 表，按 (questId, receiverId) 唯一）。 */
export interface QuestProgress {
  questId: string;
  receiverId: string;
  status: QuestStatus;
  acceptedDay: number | null;
  acceptedTick: number | null;
  completedDay: number | null;
  completedTick: number | null;
}
