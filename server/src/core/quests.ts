// server/src/core/quests.ts — Phase 7 任务系统纯规则（WX-QUEST-REQ-001/003/004/007）。
// 确定性、无 IO、无 LLM：记忆 → 任务草案；接取/完成/AI 选取的校验。镜像 economy.ts 的 resolve* 形态。

import type { MemoryEntry } from "../types/character.js";
import type { QuestDraft, QuestType, QuestProgress, QuestRecord, QuestRewardItem } from "../types/quest.js";
import { isWary } from "./reputation.js";

// —— 任务触发关键词（确定性模板）——
const DELIVER_KW = ["送给", "捎给", "送到", "带给", "送一", "交给"];
const TALK_KW = ["捎话", "打听", "问问", "带句话", "带话", "问候"];
const FETCH_KW = ["失窃", "丢了", "丢失", "找回", "想要", "采买", "缺一", "缺些", "买点", "买些"];

const MIN_IMPORTANCE = 7; // 任务信号阈值。
const REWARD_BASE = 10;
const REWARD_PER_IMPORTANCE = 2;
const REWARD_CAP = 40;

// 纯函数 FNV-1a（与生成层一致；同输入 → 同 id）。
function fnv1aHex(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function rewardFor(importance: number): number {
  return Math.min(REWARD_CAP, REWARD_BASE + Math.round(importance) * REWARD_PER_IMPORTANCE);
}

function classify(content: string): QuestType | null {
  if (DELIVER_KW.some((k) => content.includes(k))) return "deliver";
  if (TALK_KW.some((k) => content.includes(k))) return "talk";
  if (FETCH_KW.some((k) => content.includes(k))) return "fetch";
  return null;
}

function titleFor(type: QuestType, giverName: string, itemName?: string, targetName?: string): { title: string; description: string } {
  if (type === "deliver") {
    return {
      title: `替${giverName}送${itemName ?? "物件"}`,
      description: `${giverName}托你把「${itemName ?? "物件"}」送给${targetName ?? "某人"}。`,
    };
  }
  if (type === "talk") {
    return {
      title: `替${giverName}捎话`,
      description: `${giverName}请你去找${targetName ?? "某人"}说句话 / 打听一事。`,
    };
  }
  return {
    title: `替${giverName}采办${itemName ?? "物件"}`,
    description: `${giverName}想要一件「${itemName ?? "物件"}」，你若得着可交给他。`,
  };
}

/**
 * WX-QUEST-REQ-001 — 由 NPC 记忆**确定性**派生任务草案。
 * 触发：记忆 importance ≥ 7 且 content 命中模板关键词。同输入逐字段一致、id 稳定。
 * @param npc { id, name }
 * @param memories 该 NPC 的记忆
 */
export function deriveQuestsFromMemories(
  npc: { id: string; name?: string },
  memories: MemoryEntry[],
  resolveName?: (characterId: string) => string | undefined,
): QuestDraft[] {
  const giverName = npc.name || npc.id;
  const drafts: QuestDraft[] = [];
  // 稳定顺序：按记忆 id 排序，保证产出顺序确定。
  const sorted = [...memories].filter((m) => m && typeof m.content === "string").sort((a, b) => a.id.localeCompare(b.id));
  for (const m of sorted) {
    if (!(m.importance >= MIN_IMPORTANCE)) continue;
    const type = classify(m.content);
    if (!type) continue;

    const itemName = Array.isArray(m.relatedObjects) && m.relatedObjects[0] ? m.relatedObjects[0] : undefined;
    const targetId = Array.isArray(m.relatedCharacters) && m.relatedCharacters[0] ? m.relatedCharacters[0] : undefined;

    // deliver / talk 必须有目标角色；fetch 必须有目标物品。
    if ((type === "deliver" || type === "talk") && !targetId) continue;
    if ((type === "fetch" || type === "deliver") && !itemName) continue;
    if (targetId === npc.id) continue; // 目标不能是自己。

    const targetName = targetId && resolveName ? resolveName(targetId) ?? targetId : targetId;
    const { title, description } = titleFor(type, giverName, itemName, targetName);
    const rewardItems: QuestRewardItem[] | undefined = undefined;
    drafts.push({
      id: `quest_${fnv1aHex(`${npc.id}|${m.id}|${type}`)}`,
      giverId: npc.id,
      type,
      itemName,
      targetId,
      title,
      description,
      rewardGold: rewardFor(m.importance),
      rewardItems,
      memorySourceId: m.id,
    });
  }
  return drafts;
}

// —— 接取/完成/AI 选取 校验（纯规则，下个 Task 起被端点/模拟调用）——

export type QuestRuleError =
  | "not_found"
  | "not_offered"
  | "not_accepted"
  | "cross_map"
  | "self_giver"
  | "already_completed"
  | "condition_unmet"
  | "low_reputation";

export interface AcceptParams {
  quest: Pick<QuestRecord, "id" | "giverId">;
  progress: QuestProgress | null;
  actorId: string;
  sameMap: boolean;
  /** WX-REP-REQ-005：委托人（giver）对 actor 的声望；缺省 0 → 中性放行（Phase 7 行为不变）。 */
  giverReputationTowardActor?: number;
}
export type AcceptResult = { ok: true } | { ok: false; code: QuestRuleError; message: string };

/** WX-QUEST-REQ-003 / WX-REP-REQ-005 — 接取校验（actor 无关；端点层另加被控守门）。
 *  低声望（戒备）→ 委托人不愿托付（low_reputation）；声望默认 0 = 中性 → 照常可接。 */
export function resolveAcceptQuest(p: AcceptParams): AcceptResult {
  if (p.actorId === p.quest.giverId) return { ok: false, code: "self_giver", message: "不能接取自己的委托" };
  if (!p.sameMap) return { ok: false, code: "cross_map", message: "委托人不在同一地图" };
  const status = p.progress?.status ?? "offered";
  if (status === "completed") return { ok: false, code: "already_completed", message: "任务已完成" };
  if (status !== "offered") return { ok: false, code: "not_offered", message: "任务当前不可接取" };
  if (isWary(p.giverReputationTowardActor ?? 0))
    return { ok: false, code: "low_reputation", message: "委托人对你戒备，不愿托付" };
  return { ok: true };
}

export interface CompleteParams {
  quest: Pick<QuestRecord, "type" | "itemName" | "targetId">;
  progress: QuestProgress | null;
  receiverInventoryNames: string[];
  nearTargetId: boolean;
  dialoguedTargetIds: string[];
  sameMap: boolean;
}
export type CompleteResult =
  | { ok: true; consumeItem: string | null }
  | { ok: false; code: QuestRuleError; message: string };

/** WX-QUEST-REQ-004 — 完成校验 + 完成条件判定（actor 无关）。 */
export function resolveCompleteQuest(p: CompleteParams): CompleteResult {
  const status = p.progress?.status ?? "offered";
  if (status === "completed") return { ok: false, code: "already_completed", message: "任务已完成" };
  if (status !== "accepted") return { ok: false, code: "not_accepted", message: "任务尚未接取" };
  if (!p.sameMap) return { ok: false, code: "cross_map", message: "目标不在同一地图" };

  const { type, itemName, targetId } = p.quest;
  if (type === "fetch") {
    if (!itemName || !p.receiverInventoryNames.includes(itemName))
      return { ok: false, code: "condition_unmet", message: "尚未取得目标物品" };
    return { ok: true, consumeItem: itemName };
  }
  if (type === "deliver") {
    if (!itemName || !p.receiverInventoryNames.includes(itemName))
      return { ok: false, code: "condition_unmet", message: "背包里没有要送的物品" };
    if (!p.nearTargetId) return { ok: false, code: "condition_unmet", message: "尚未到达交付对象身边" };
    return { ok: true, consumeItem: itemName };
  }
  // talk
  if (!targetId || !p.dialoguedTargetIds.includes(targetId))
    return { ok: false, code: "condition_unmet", message: "尚未与目标对话" };
  return { ok: true, consumeItem: null };
}

/**
 * WX-QUEST-REQ-009 — AI 确定性选一个可接的同图任务（排除自身委托/已满额）。
 * 分散接取：按 fnv1aHex(aiId + "|" + questId) 升序取第一（不同 AI 对同一列表产生分散偏好）。
 * 纯函数、无随机、同输入同输出；giverId===aiId 排除；空列表返回 null。
 * @param aiId AI 角色 id
 * @param offered 同图、status='offered' 且该 AI 尚未接取的任务草案
 * @returns 选中的任务 id 或 null
 */
export function resolveAiQuestPick(aiId: string, offered: Array<Pick<QuestRecord, "id" | "giverId">>): string | null {
  const pickable = offered
    .filter((q) => q.giverId !== aiId)
    .map((q) => ({ id: q.id, key: fnv1aHex(`${aiId}|${q.id}`) }))
    // 主序按哈希升序（分散）；哈希相同则按 id 字典序兜底（确定性稳定）。
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.id.localeCompare(b.id)));
  return pickable[0]?.id ?? null;
}

/** WX-QUEST-REQ-008 — AI 已接任务是否超时放弃（纯规则，无 IO 无随机）。
 *  规则：当前游戏日 - 接取游戏日 >= 阈值（默认 2）→ 放弃；acceptedDay 为 null（旧行）→ 永不超时。 */
export function resolveAiQuestAbandon(
  acceptedDay: number | null,
  currentDay: number,
  thresholdDays = 2,
): boolean {
  if (acceptedDay == null) return false; // 旧行 / 未记录接取日 → 不超时。
  return currentDay - acceptedDay >= thresholdDays;
}
