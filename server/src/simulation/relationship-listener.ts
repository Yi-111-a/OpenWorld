// server/src/simulation/relationship-listener.ts
// 活小镇第二步·关系累积编排（WX-REL-REQ-003 / spec/020 §1）。
//
// 门控：process.env.WX_AGENT_BRAIN !== "1" 时，本模块的一切公开函数均立即返回、零查询、零写入
// （与 agent-brain/step.ts 的 isAgentBrainEnabled 同款红线，见 spec/018 先例）。
//
// 双路径覆盖同一份 events 表（唯一真相）：
//   1) registerRelationshipListener(eventBus) 订阅既有 "tick_events"（simulation.ts/fast-forward.ts/
//      god.ts 已在向它 emit，本模块只订阅，不改这些文件）——覆盖自动模拟 tick 产生的事件。
//   2) scanAndApplyNewEvents() 按 events 表隐式 rowid 从水位线继续读——覆盖不经过 tick_events 的
//      命令端点（/api/attack、/api/buy、/api/sell、/api/player-dialogue/end 等），因为这些端点本就
//      先把事件落库到共享 events 表，与事件来自谁（含玩家附身期间）无关。
// 两条路径共用 applyEventForRelationships，按事件 id 去重（relationship_processed_events），
// 保证同一事件不会被两条路径重复应用。
//
// 守 WX-SEC-REQ-001：LLM 不参与关系数值计算，只读既有领域事件 + 纯规则映射。

import { EventEmitter } from "node:events";
import { getDb } from "../store/db.js";
import {
  bumpRelationship,
  isEventProcessed,
  markEventProcessed,
  getRelationship,
  setLabel,
  getWatermark,
  setWatermark,
} from "../store/relationship-store.js";
import { appendEvent } from "../store/event-store.js";
import {
  resolveRelationshipDelta,
  resolveRelationshipLabel,
  applyDailyCap,
  buildAttackMemoryTags,
  parseAttackMemoryTags,
  resolveHearsayAttackPenalty,
} from "../core/relationship.js";
import { insertMemory } from "../store/memory-store.js";
import { generateId } from "../utils/id-generator.js";
import type { SimulationEvent } from "../types/index.js";
import type { MemoryEntry } from "../types/character.js";

/** Gate check — mirrors agent-brain/step.ts's isAgentBrainEnabled (spec/018 precedent). */
export function isRelationshipSystemEnabled(): boolean {
  return process.env.WX_AGENT_BRAIN === "1";
}

const RELEVANT_TYPES = new Set(["dialogue", "combat_attack", "npc_goods_sold", "npc_goods_bought"]);

interface DbEventRow {
  rowid: number;
  id: string;
  game_day: number;
  game_tick: number;
  type: string;
  actor_id: string | null;
  target_id: string | null;
  location: string;
  data: string;
  tags: string;
}

function rowToEvent(row: DbEventRow): SimulationEvent {
  return {
    id: row.id,
    gameDay: row.game_day,
    gameTick: row.game_tick,
    type: row.type as SimulationEvent["type"],
    actorId: row.actor_id ?? undefined,
    targetId: row.target_id ?? undefined,
    location: row.location,
    data: JSON.parse(row.data),
    tags: JSON.parse(row.tags),
  };
}

/**
 * WX-REL-REQ-003 — 把一对 (fromId,toId) 的一次 delta 应用为：读-加-每日封顶-钳-写 + 状态机重判 +
 * 变化时落 relationship_change 事件。`dailyKey` 为 undefined 时不做每日封顶记账（用于负向来源）。
 */
function applyDeltaToPair(params: {
  fromId: string;
  toId: string;
  affinityDelta: number;
  familiarityDelta: number;
  dailyKey?: string;
  gameTime: { day: number; tick: number };
  location: string;
}): void {
  const { fromId, toId, affinityDelta, familiarityDelta, dailyKey, gameTime, location } = params;
  if (!fromId || !toId || fromId === toId) return;

  const before = getRelationship(fromId, toId);

  let cappedAffinityDelta = affinityDelta;
  let cappedFamiliarityDelta = familiarityDelta;
  if (dailyKey !== undefined) {
    const usedAffinity = before.dailyKey === dailyKey ? before.dailyAffinityUsed : 0;
    const usedFamiliarity = before.dailyKey === dailyKey ? before.dailyFamiliarityUsed : 0;
    cappedAffinityDelta = applyDailyCap(usedAffinity, affinityDelta, 6);
    cappedFamiliarityDelta = applyDailyCap(usedFamiliarity, familiarityDelta, 3);
  }

  const after = bumpRelationship({
    fromId,
    toId,
    affinityDelta: cappedAffinityDelta,
    familiarityDelta: cappedFamiliarityDelta,
    dailyKey,
    time: gameTime,
  });

  if (after.labelIsFixed) return;

  const mutual = getRelationship(toId, fromId);
  const nextLabel = resolveRelationshipLabel({
    current: after.label,
    affinity: after.affinity,
    familiarity: after.familiarity,
    isFixed: after.labelIsFixed,
    mutualAffinity: mutual.affinity,
  });

  if (nextLabel !== after.label) {
    setLabel(fromId, toId, nextLabel, gameTime);
    appendEvent({
      id: generateId(),
      gameDay: gameTime.day,
      gameTick: gameTime.tick,
      type: "relationship_change",
      actorId: fromId,
      targetId: toId,
      location,
      data: {
        fromId,
        toId,
        previousLabel: after.label,
        newLabel: nextLabel,
        affinity: after.affinity,
        familiarity: after.familiarity,
      },
      tags: ["relationship"],
    });
  }
}

/**
 * WX-REL-REQ-003 — 纯编排：把一条既有领域事件按规则应用到关系数值（含状态机）。
 * 幂等：已处理过的事件 id 直接跳过。门控关时立即返回。
 */
export function applyEventForRelationships(event: SimulationEvent): void {
  if (!isRelationshipSystemEnabled()) return;
  if (!event.id || isEventProcessed(event.id)) return;
  if (!RELEVANT_TYPES.has(event.type)) {
    markEventProcessed(event.id);
    return;
  }

  const gameTime = { day: event.gameDay, tick: event.gameTick };
  const dailyKey = `day:${event.gameDay}`;

  if (event.type === "dialogue") {
    if (event.data?.phase !== "complete") {
      markEventProcessed(event.id);
      return;
    }
    const participants: string[] = Array.isArray(event.data?.participants)
      ? event.data.participants.filter((id: unknown): id is string => typeof id === "string")
      : [event.actorId, event.targetId].filter((id): id is string => !!id);
    const [a, b] = participants;
    if (a && b && a !== b) {
      const { affinity, familiarity } = resolveRelationshipDelta("dialogue", "complete");
      applyDeltaToPair({ fromId: a, toId: b, affinityDelta: affinity, familiarityDelta: familiarity, dailyKey, gameTime, location: event.location });
      applyDeltaToPair({ fromId: b, toId: a, affinityDelta: affinity, familiarityDelta: familiarity, dailyKey, gameTime, location: event.location });
    }
  } else if (event.type === "combat_attack") {
    const attackerId = event.actorId;
    const victimId = event.targetId;
    if (attackerId && victimId) {
      const { affinity, familiarity } = resolveRelationshipDelta("combat_attack");
      // 单向：受害者对攻击者计负分（daily cap 不适用于负向来源）。
      applyDeltaToPair({ fromId: victimId, toId: attackerId, affinityDelta: affinity, familiarityDelta: familiarity, gameTime, location: event.location });

      // WX-EXP-REQ-003（spec/022）——为受害者写入一条带**机器可读攻击语义 tags** 的亲历记忆
      // （合法知识入口「亲身经历」；LLM 不参与，内容确定性模板）。确定性八卦兜底透传源记忆
      // tags（gossip.ts sourceTags），因此这条记忆经对话传播出去的每一代 hearsay 都携带
      // attack:<施暴者>/victim:<受害者>，供 scanHearsayForRelationshipPenalties 消费。
      // 幂等：本函数已按事件 id 去重（isEventProcessed），同一攻击事件只写一次。
      writeVictimAttackMemory({ attackerId, victimId, gameTime, location: event.location });
    }
  } else if (event.type === "npc_goods_sold" || event.type === "npc_goods_bought") {
    const a = event.actorId;
    const b = event.targetId;
    if (a && b && a !== b) {
      const { affinity, familiarity } = resolveRelationshipDelta(event.type);
      applyDeltaToPair({ fromId: a, toId: b, affinityDelta: affinity, familiarityDelta: familiarity, dailyKey, gameTime, location: event.location });
      applyDeltaToPair({ fromId: b, toId: a, affinityDelta: affinity, familiarityDelta: familiarity, dailyKey, gameTime, location: event.location });
    }
  }

  markEventProcessed(event.id);
}

/** WX-EXP-REQ-003 — 受害者「被攻击」亲历记忆的 importance（高于对话记忆的 5，保证确定性八卦优先传播遭遇而非日常寒暄）。 */
export const VICTIM_ATTACK_MEMORY_IMPORTANCE = 8;

/**
 * WX-EXP-REQ-003 — 为受害者落一条带攻击语义 tags 的亲历记忆（确定性模板，不经 LLM）。
 * 直接走 memory-store（与 memoryManager.addMemory 同一 INSERT 契约与缺省值）；
 * 本模块无 characterManager 依赖，内容以角色 id 指代施暴者（确定性、可审计）。
 */
function writeVictimAttackMemory(params: {
  attackerId: string;
  victimId: string;
  gameTime: { day: number; tick: number };
  location: string;
}): void {
  const { attackerId, victimId, gameTime, location } = params;
  const memory: MemoryEntry = {
    id: generateId(),
    characterId: victimId,
    type: "experience",
    content: `遭到「${attackerId}」的攻击，受了伤，心有余悸`,
    gameDay: gameTime.day,
    gameTick: gameTime.tick,
    importance: VICTIM_ATTACK_MEMORY_IMPORTANCE,
    emotionalValence: -4,
    emotionalIntensity: 5,
    relatedCharacters: [attackerId],
    relatedLocation: location,
    relatedObjects: [],
    tags: buildAttackMemoryTags(attackerId, victimId),
    decayFactor: 1.0,
    accessCount: 0,
    isLongTerm: false,
  };
  insertMemory(memory);
}

/** scanHearsayForRelationshipPenalties 的去重键（复用 relationship_processed_events 表）。 */
function hearsayPenaltyDedupKey(memoryId: string): string {
  return `hearsay-penalty:${memoryId}`;
}

interface DbMemoryRow {
  id: string;
  character_id: string;
  type: string;
  game_day: number;
  game_tick: number;
  related_location: string;
  tags: string;
}

/**
 * WX-EXP-REQ-003（spec/022）——「hearsay 获知好友被攻击 → 对施暴者 -15」消费编排。
 * 扫描 memories 表中带攻击语义 tags 的 hearsay 记忆（LIKE 粗筛 + 应用层精确解析），
 * 对每条：持有者 ∉ {施暴者, 受害者} 且持有者对受害者标签 ∈ {朋友, 恋人} →
 * 持有者对施暴者 affinity -15（负向来源，不受每日封顶），状态机重判（可跌入仇人）。
 * 幂等：按记忆 id 去重（relationship_processed_events，键前缀 hearsay-penalty:）。
 * 门控关时立即返回 { applied: 0 }，零查询、零写入。
 */
export function scanHearsayForRelationshipPenalties(): { applied: number } {
  if (!isRelationshipSystemEnabled()) return { applied: 0 };

  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, character_id, type, game_day, game_tick, related_location, tags
       FROM memories
       WHERE type = 'hearsay' AND tags LIKE '%attack:%'
       ORDER BY rowid ASC`,
    )
    .all() as DbMemoryRow[];

  let applied = 0;
  for (const row of rows) {
    const dedupKey = hearsayPenaltyDedupKey(row.id);
    if (isEventProcessed(dedupKey)) continue;

    let tags: string[];
    try {
      tags = JSON.parse(row.tags) as string[];
    } catch {
      // tags 列损坏（非法 JSON）：标记已处理防止每次扫描重复解析失败，并记录告警（不吞异常语义：留痕）。
      // eslint-disable-next-line no-console
      console.warn(`[relationship-listener] hearsay memory ${row.id} has unparseable tags, skipping`);
      markEventProcessed(dedupKey);
      continue;
    }

    const parsed = parseAttackMemoryTags(tags);
    if (!parsed) {
      markEventProcessed(dedupKey);
      continue;
    }

    const holderId = row.character_id;
    const holderToVictim = getRelationship(holderId, parsed.victimId);
    const delta = resolveHearsayAttackPenalty({
      holderId,
      attackerId: parsed.attackerId,
      victimId: parsed.victimId,
      holderToVictimLabel: holderToVictim.label,
    });

    if (delta) {
      applyDeltaToPair({
        fromId: holderId,
        toId: parsed.attackerId,
        affinityDelta: delta.affinity,
        familiarityDelta: delta.familiarity,
        // 负向来源：不传 dailyKey（与 combat_attack 同款，不受每日封顶）。
        gameTime: { day: row.game_day, tick: row.game_tick },
        location: row.related_location,
      });
      applied++;
    }
    markEventProcessed(dedupKey);
  }
  return { applied };
}

let listenerRegistered = false;

/**
 * WX-REL-REQ-003 — 订阅既有 eventBus 的 "tick_events"（不改 simulation-engine.ts / fast-forward.ts /
 * god.ts，只订阅它们已经在 emit 的既有总线）。门控关时注册的 handler 内部立即短路。
 * 幂等：重复调用不会重复注册（供路由模块在多次 require 场景下安全调用）。
 */
export function registerRelationshipListener(eventBus: EventEmitter): void {
  if (listenerRegistered) return;
  listenerRegistered = true;
  eventBus.on("tick_events", (payload: { gameTime: { day: number; tick: number }; events: SimulationEvent[] }) => {
    if (!isRelationshipSystemEnabled()) return;
    for (const event of payload.events ?? []) {
      applyEventForRelationships(event);
    }
    // WX-EXP-REQ-003：每个 tick 批次后消费新出现的攻击语义 hearsay（对话 finalize 在
    // tick 内写入的 hearsay 记忆在此被结算；按记忆 id 去重，重复调用零效果）。
    scanHearsayForRelationshipPenalties();
  });
}

/** 供测试重置模块级注册标记（生产代码不调用）。 */
export function __resetListenerRegistrationForTests(): void {
  listenerRegistered = false;
}

/**
 * WX-REL-REQ-003 — 水位线扫描：从上次处理位置（events 表隐式 rowid）继续读新事件并应用。
 * 门控关时立即返回 { processed: 0 }，零查询、零写入。
 */
export function scanAndApplyNewEvents(): { processed: number } {
  if (!isRelationshipSystemEnabled()) return { processed: 0 };

  const db = getDb();
  const watermark = getWatermark();
  const rows = db
    .prepare(`SELECT rowid, * FROM events WHERE rowid > ? ORDER BY rowid ASC`)
    .all(watermark) as DbEventRow[];

  let processed = 0;
  let maxRowid = watermark;
  for (const row of rows) {
    const event = rowToEvent(row);
    applyEventForRelationships(event);
    processed++;
    if (row.rowid > maxRowid) maxRowid = row.rowid;
  }
  if (maxRowid > watermark) setWatermark(maxRowid);

  // WX-EXP-REQ-003：与 tick_events 路径对称——读路径（GET /api/relationships 等）扫描后
  // 同样消费新出现的攻击语义 hearsay（按记忆 id 去重，幂等）。
  scanHearsayForRelationshipPenalties();

  return { processed };
}
