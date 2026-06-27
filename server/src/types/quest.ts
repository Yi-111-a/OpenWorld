// server/src/types/quest.ts — Phase 7 任务/目标类型（WX-QUEST-REQ-001/002）。

export type QuestType = "fetch" | "deliver" | "talk";
export type QuestStatus = "offered" | "accepted" | "completed" | "failed";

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
