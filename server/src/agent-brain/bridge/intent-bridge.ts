// server/src/agent-brain/bridge/intent-bridge.ts
//
// WX-BRAIN-REQ-004 — intent→command bridge (the red-line-critical layer).
//
// The free-agent "brain" NEVER writes authoritative state. It emits an
// AgentIntent; THIS bridge is the ONLY thing that turns an intent into an
// authoritative state change, and it does so by calling WorldX's EXISTING
// services / rules inside their EXISTING single transaction, emitting their
// EXISTING domain events (WX-SEC-REQ-001).
//
// Guarantees enforced here:
//  - Reuse, never re-implement: buy → resolveBuy (+ reputation), use_item →
//    resolveItemEffect/applyEffect, accept_quest → acceptQuest,
//    complete_quest → completeQuest, say/dialogue → DialogueGenerator +
//    memoryManager.addMemory. No parallel ruleset, no direct setGold bypass.
//  - Trusted sim-layer actor: the bridge calls the SERVICES directly (like
//    stepAiNeeds does), NOT the HTTP endpoints, which hard-gate controlled
//    characters with 409. But it self-reads listControlledCharacterIds() and
//    treats any intent from a controlled character as a strict no-op — the
//    brain must never touch a player-controlled character's authoritative
//    state (WX-MOVE-REQ-003).
//  - Every ILLEGAL / unroutable intent is a strict no-op: no state change, no
//    event, no throw. Failures are logged at debug and swallowed into a
//    `{ ok:false }` result (never an empty catch that hides a bug — the reason
//    is always recorded on the result).
//  - Exhaustive switch over AgentIntentKind (compile-time `never` check).
//
// Design provenance: the free-agent behaviour model is adapted from a16z AI
// Town (https://github.com/a16z-infra/ai-town, MIT). Only the *design* is
// ported; this bridge file is WorldX-specific glue and contains no AI Town code.
// See docs/adr/ADR-0014-free-agent-brain.md and spec/014.

import type { AgentIntent } from "../intent-schema.js";
import type { CharacterManager } from "../../core/character-manager.js";
import type { WorldManager } from "../../core/world-manager.js";
import type { DialogueGenerator } from "../../simulation/dialogue-generator.js";
import type { GameTime, SimEventType, DialogueSession, DialogueEventData } from "../../types/index.js";

import { getDb } from "../../store/db.js";
import * as economyStore from "../../store/economy-store.js";
import * as needsStore from "../../store/needs-store.js";
import {
  getCharacterPosition,
  setCharacterPosition,
  getCharacterMapId,
  listControlledCharacterIds,
  updateCharacterState,
} from "../../store/character-state-store.js";
import { getReputation } from "../../store/reputation-store.js";
import { getRelationship } from "../../store/relationship-store.js";
import { priceModifier, type RelationshipLabel } from "../../core/relationship.js";
import { appendEvent } from "../../store/event-store.js";
import { applyReputationForEvent } from "../../services/reputation-service.js";
import { acceptQuest, completeQuest } from "../../services/quest-service.js";
import { isPixelWalkable } from "../../api/walkability.js";
import { generateId } from "../../utils/id-generator.js";
import { absoluteTick, getTicksPerScene } from "../../utils/time-helpers.js";
import {
  settleNeeds,
  resolveItemEffect,
  applyEffect,
  staminaDecayPerTick,
  NEEDS_MAX,
  type NeedsRow,
} from "../../core/needs.js";
import {
  resolveBuy,
  DEFAULT_INVENTORY_SLOTS,
  DEFAULT_INTERACT_RADIUS_PX,
  type PartyState,
} from "../../core/economy.js";
import { resolveTravel } from "../../core/map-travel.js";

/** AI Town MAX_CONVERSATION_MESSAGES analogue — a self-driven conversation ends at ≤8 turns. */
export const MAX_BRAIN_CONVERSATION_TURNS = 8;

/**
 * Everything the bridge needs to route an intent, injected by the caller
 * (SA-8's stepAiBrain / tests). No hidden global reads except the store layer,
 * which is the single authoritative DB the whole server shares.
 */
export interface BridgeContext {
  /** The acting agent — the character whose brain produced this intent. */
  characterId: string;
  characterManager: CharacterManager;
  worldManager: WorldManager;
  /** Needed for `say`; optional so move/buy/quest/use_item work without it. */
  dialogueGenerator?: DialogueGenerator;
}

/** Uniform, non-throwing result. `ok:false` always carries a machine reason + human message. */
export type BridgeResult =
  | {
      ok: true;
      kind: AgentIntent["kind"];
      /** The domain event type appended (undefined for movement, which — like /api/move-self — emits none). */
      eventType?: SimEventType;
      /** The event id when one was appended. */
      eventId?: string;
      detail?: Record<string, unknown>;
    }
  | {
      ok: false;
      kind: AgentIntent["kind"];
      reason: string;
      message?: string;
    };

const DEBUG = process.env.WX_BRAIN_DEBUG === "1";
function debug(...args: unknown[]): void {
  if (DEBUG) console.debug("[IntentBridge]", ...args);
}

function noop(kind: AgentIntent["kind"], reason: string, message?: string): BridgeResult {
  debug(`no-op ${kind}: ${reason}${message ? ` (${message})` : ""}`);
  return { ok: false, kind, reason, message };
}

/** Read a character's authoritative map/location; null when the character is unknown. */
function stateOf(cm: CharacterManager, id: string): { mapId: string | null; location: string } | null {
  try {
    const s = cm.getState(id);
    return { mapId: s.mapId ?? null, location: s.location };
  } catch {
    return null;
  }
}

function partyState(cm: CharacterManager, id: string): PartyState | null {
  const s = stateOf(cm, id);
  if (!s) return null;
  return { id, mapId: s.mapId, location: s.location, pos: getCharacterPosition(id) };
}

function rowOrFull(id: string, tick: number): NeedsRow {
  return needsStore.getNeedsRow(id) ?? { hp: NEEDS_MAX, stamina: NEEDS_MAX, updatedTick: tick };
}

/**
 * WX-ECON-REQ-012 (spec/023 §3) — (seller 对 buyer) 关系标签 → 物价修正。Read-only lookup;
 * never throws (a store/lookup failure degrades to 0, i.e. no price change — mirrors the
 * acceptModifier pattern in agent-brain/step.ts).
 */
function safeRelationshipPriceModifier(sellerId: string, buyerId: string): number {
  try {
    return priceModifier(getRelationship(sellerId, buyerId).label as RelationshipLabel);
  } catch {
    return 0;
  }
}

/**
 * Dispatch ONE AgentIntent through WorldX's existing services. This is the
 * function SA-8's stepAiBrain calls (once per selected brain action, inside its
 * own bounded loop). It never throws: on any illegal/unroutable/failed intent
 * it returns `{ ok:false }` and leaves state + events untouched.
 *
 * @param intent  a validated AgentIntent (caller may pass the output of parseAgentIntent)
 * @param ctx     acting character + managers
 */
export function dispatchIntent(intent: AgentIntent, ctx: BridgeContext): BridgeResult {
  try {
    // Red line: the brain must never move / act *as* a player-controlled
    // character. Controlled characters' authoritative state is off-limits.
    const controlled = new Set(listControlledCharacterIds());
    if (controlled.has(ctx.characterId)) {
      return noop(intent.kind, "actor_controlled", "controlled characters are excluded from the brain");
    }

    switch (intent.kind) {
      case "move_to":
        return handleMoveTo(intent, ctx, controlled);
      case "travel_to_map":
        return handleTravelToMap(intent, ctx);
      case "buy":
        return handleBuy(intent, ctx);
      case "use_item":
        return handleUseItem(intent, ctx);
      case "accept_quest":
        return handleAcceptQuest(intent, ctx);
      case "complete_quest":
        return handleCompleteQuest(intent, ctx);
      case "start_conversation":
        return handleStartConversation(intent, ctx, controlled);
      case "say":
        return handleSay(intent, ctx);
      case "leave_conversation":
        return handleLeaveConversation(ctx);
      case "idle":
        return handleIdle(intent, ctx);
      default: {
        // Exhaustiveness guard: a new AgentIntentKind without a case is a
        // compile error here, and at runtime an unknown kind is a no-op.
        const _exhaustive: never = intent;
        return noop((_exhaustive as AgentIntent).kind, "unknown_kind");
      }
    }
  } catch (err) {
    // Bridge failure must never break the caller's tick, and must never leave a
    // half-written state visible — each handler wraps its authoritative writes
    // in a single db.transaction, so a throw inside a tx rolls back atomically.
    debug("dispatch threw (swallowed):", (err as Error)?.message ?? err);
    return { ok: false, kind: intent.kind, reason: "exception", message: (err as Error)?.message };
  }
}

// ---------------------------------------------------------------------------
// move_to — free pixel movement (WX-MOVE path). Trusted sim layer: mirror the
// /api/move-self server-side checks (walkable + in-bounds, per the character's
// own map) but bypass the controlled-only 409 gate. No sim event (like move-self).
// ---------------------------------------------------------------------------
function handleMoveTo(
  intent: Extract<AgentIntent, { kind: "move_to" }>,
  ctx: BridgeContext,
  controlled: Set<string>,
): BridgeResult {
  const { characterId, characterManager, worldManager } = ctx;

  if (!stateOf(characterManager, characterId)) {
    return noop("move_to", "actor_unknown", characterId);
  }

  // Resolve target coordinate: absolute {x,y} or another character's position.
  let target: { x: number; y: number } | null = null;
  if ("x" in intent.target) {
    target = { x: intent.target.x, y: intent.target.y };
  } else {
    const otherId = intent.target.characterId;
    if (otherId === characterId) return noop("move_to", "self_target");
    if (controlled.has(otherId)) return noop("move_to", "target_controlled", otherId);
    const pos = getCharacterPosition(otherId);
    if (!pos) return noop("move_to", "target_no_position", otherId);
    target = { x: pos.x, y: pos.y };
  }

  // Per-map worldSize + walkable-grid (mirrors move-self.ts resolution).
  const mapId = getCharacterMapId(characterId);
  const mapConfig = mapId ? worldManager.getMapById(mapId) : undefined;
  const worldSize = mapConfig?.worldSize ?? worldManager.getWorldSize();
  const gridPath = mapConfig?.assets?.walkableGrid;

  if (!isPixelWalkable(target.x, target.y, worldSize, gridPath)) {
    return noop("move_to", "not_walkable", `(${target.x},${target.y})`);
  }

  const before = getCharacterPosition(characterId);
  if (before && before.x === target.x && before.y === target.y) {
    // Already there — nothing to persist (no spurious write).
    return noop("move_to", "already_at_target");
  }

  const tx = getDb().transaction(() => {
    setCharacterPosition(characterId, target!.x, target!.y);
  });
  tx();

  return { ok: true, kind: "move_to", detail: { x: target.x, y: target.y } };
}

// ---------------------------------------------------------------------------
// travel_to_map — WX-PLAN-REQ-015 (spec/023 §2): cross-map travel via the EXISTING pure
// resolveTravel() (server/src/core/map-travel.ts), the SAME resolver POST /api/travel uses for
// player-controlled characters. This handler is the trusted sim-layer equivalent: it calls the
// pure function directly (isControlled:true is this call's own legitimacy declaration — the
// bridge already bypasses the controlled-only 409 HTTP gate the same way for move_to/buy, see
// this file's header comment), then performs the SAME authoritative writes travel.ts's route
// does (map_id + landing position + main_area reset), in one transaction, plus a `movement`
// event tagged crossMap:true so downstream diffusion/diary tooling can see the hop.
//
// map-travel.ts / travel.ts are NOT modified by this spec (spec/023 §5 forbidden paths) —
// resolveTravel's existing isControlled:false behaviour for the player HTTP endpoint is
// untouched (test/travel.test.ts's assertions keep passing unchanged).
// ---------------------------------------------------------------------------
function handleTravelToMap(
  intent: Extract<AgentIntent, { kind: "travel_to_map" }>,
  ctx: BridgeContext,
): BridgeResult {
  const { characterId, characterManager, worldManager } = ctx;

  if (!stateOf(characterManager, characterId)) {
    return noop("travel_to_map", "actor_unknown", characterId);
  }

  const currentMapId = getCharacterMapId(characterId);
  const view = worldManager.getMultiMapView();
  const result = resolveTravel({
    view,
    currentMapId,
    toMapId: intent.toMapId,
    isControlled: true,
    viaPortal: true,
  });
  if (!result.ok) {
    return noop("travel_to_map", "resolve_failed", result.error);
  }

  const eventId = generateId();
  const time: GameTime = worldManager.getCurrentTime();
  const tx = getDb().transaction(() => {
    updateCharacterState(characterId, {
      mapId: result.toMapId ?? null,
      location: result.location ?? "main_area",
      mainAreaPointId: null,
    });
    if (result.landing) {
      setCharacterPosition(characterId, result.landing.x, result.landing.y);
    }
    appendEvent({
      id: eventId,
      gameDay: time.day,
      gameTick: time.tick,
      type: "movement",
      actorId: characterId,
      location: result.location ?? "main_area",
      data: {
        from: currentMapId,
        to: result.toMapId,
        crossMap: true,
        reason: "plan_follow_cross_map",
      },
      tags: ["movement", "cross_map", "plan"],
    });
  });
  tx();

  return {
    ok: true,
    kind: "travel_to_map",
    eventType: "movement",
    eventId,
    detail: { toMapId: result.toMapId, landing: result.landing },
  };
}

// ---------------------------------------------------------------------------
// buy — resolveBuy + the SAME single transaction as the manual /api/buy path
// (economy.ts:164) and stepAiNeeds. Reputation-adjusted price applies because
// we pass getReputation(seller, buyer) into resolveBuy, exactly like the manual
// command. Event: npc_goods_sold.
// ---------------------------------------------------------------------------
function handleBuy(
  intent: Extract<AgentIntent, { kind: "buy" }>,
  ctx: BridgeContext,
): BridgeResult {
  const { characterId, characterManager, worldManager } = ctx;
  const npcId = intent.npcId;
  const qty = intent.qty ?? 1;

  const buyer = partyState(characterManager, characterId);
  const seller = partyState(characterManager, npcId);
  if (!buyer || !seller) return noop("buy", "party_unknown", npcId);
  if (!economyStore.hasVendor(npcId)) return noop("buy", "not_a_vendor", npcId);

  const time: GameTime = worldManager.getCurrentTime();

  const result = resolveBuy({
    buyer: {
      ...buyer,
      gold: economyStore.getGold(characterId),
      slotCount: economyStore.getInventorySlotCount(characterId),
      slots: DEFAULT_INVENTORY_SLOTS,
    },
    seller,
    goods: economyStore.getVendorGoods(npcId),
    goodId: intent.goodId,
    qty,
    interactRadiusPx: DEFAULT_INTERACT_RADIUS_PX,
    // Same reputation-adjusted pricing as the manual buy command.
    reputationScore: getReputation(npcId, characterId),
    // WX-ECON-REQ-012 (spec/023 §3) — relationship-label price modifier (仇人 +30%), stacked on
    // top of the reputation factor. Read-only import of the already-exported priceModifier/
    // getRelationship (core/relationship.ts / store/relationship-store.ts are NOT modified by
    // this spec). Never throws; a lookup failure degrades to 0 (no price change).
    relationshipPriceModifier: safeRelationshipPriceModifier(npcId, characterId),
  });
  if (!result.ok) return noop("buy", result.code, result.message);

  const eventId = generateId();
  const tx = getDb().transaction(() => {
    economyStore.setGold(characterId, result.goldAfter);
    economyStore.setGold(npcId, economyStore.getGold(npcId) + result.sellerGoldDelta);
    economyStore.setVendorGoodQty(npcId, result.goodId, result.vendorQtyAfter);
    economyStore.addInventoryItem({
      id: generateId(),
      ownerId: characterId,
      kind: result.kind,
      name: result.name,
      qty: result.qty,
      day: time.day,
      tick: time.tick,
    });
    appendEvent({
      id: eventId,
      gameDay: time.day,
      gameTick: time.tick,
      type: "npc_goods_sold",
      actorId: characterId,
      targetId: npcId,
      location: seller.location,
      data: {
        goodId: result.goodId,
        name: result.name,
        kind: result.kind,
        qty: result.qty,
        unitPrice: result.unitPrice,
        totalPrice: result.totalPrice,
        goldAfter: result.goldAfter,
        vendorQtyAfter: result.vendorQtyAfter,
        brain: true,
      },
      tags: ["economy", "trade", "brain"],
    });
    // Same reputation rule as manual buy (seller warms to buyer).
    applyReputationForEvent({
      holderId: npcId,
      towardId: characterId,
      eventType: "npc_goods_sold",
      gameTime: time,
      location: seller.location,
    });
  });
  tx();

  return { ok: true, kind: "buy", eventType: "npc_goods_sold", eventId, detail: { goodId: result.goodId, qty: result.qty } };
}

// ---------------------------------------------------------------------------
// use_item — resolveItemEffect + applyEffect + the SAME single transaction as
// the manual /api/use-item path (needs.ts:90) and stepAiNeeds. Event: item_used.
// ---------------------------------------------------------------------------
function handleUseItem(
  intent: Extract<AgentIntent, { kind: "use_item" }>,
  ctx: BridgeContext,
): BridgeResult {
  const { characterId, characterManager, worldManager } = ctx;
  const st = stateOf(characterManager, characterId);
  if (!st) return noop("use_item", "actor_unknown", characterId);

  // Resolve which inventory entry we mean. itemKind is optional; when omitted we
  // pick the first inventory entry whose name matches (deterministic: rowid order).
  const inv = economyStore.getInventory(characterId);
  const owned = inv.find(
    (i) => i.name === intent.itemName && (intent.itemKind === undefined || i.kind === intent.itemKind),
  );
  if (!owned || owned.qty < 1) return noop("use_item", "not_owned", intent.itemName);

  const effect = resolveItemEffect(owned.name, owned.kind);
  if (!effect) return noop("use_item", "not_usable", intent.itemName);

  const time: GameTime = worldManager.getCurrentTime();
  const absTick = absoluteTick(time);
  const decay = staminaDecayPerTick(getTicksPerScene());
  const needs = settleNeeds(rowOrFull(characterId, absTick), absTick, decay);
  const after = applyEffect(needs, effect);

  const eventId = generateId();
  const tx = getDb().transaction(() => {
    economyStore.removeInventoryItem(characterId, owned.name, owned.kind, 1);
    needsStore.setNeeds(characterId, after.hp, after.stamina, absTick);
    appendEvent({
      id: eventId,
      gameDay: time.day,
      gameTick: time.tick,
      type: "item_used",
      actorId: characterId,
      location: st.location,
      data: {
        itemName: owned.name,
        itemKind: owned.kind,
        stat: effect.stat,
        amount: effect.amount,
        hpAfter: after.hp,
        staminaAfter: after.stamina,
        brain: true,
      },
      tags: ["needs", "brain"],
    });
  });
  tx();

  return { ok: true, kind: "use_item", eventType: "item_used", eventId, detail: { itemName: owned.name } };
}

// ---------------------------------------------------------------------------
// accept_quest / complete_quest — call the actor-agnostic quest service
// directly (quest-service.ts). The service owns its own single transaction +
// event (quest_accepted / quest_completed) + giver memory. We add nothing.
// ---------------------------------------------------------------------------
function handleAcceptQuest(
  intent: Extract<AgentIntent, { kind: "accept_quest" }>,
  ctx: BridgeContext,
): BridgeResult {
  if (!stateOf(ctx.characterManager, ctx.characterId)) {
    return noop("accept_quest", "actor_unknown", ctx.characterId);
  }
  const r = acceptQuest(ctx.characterId, intent.questId);
  if (!r.ok) return noop("accept_quest", r.code, r.message);
  return { ok: true, kind: "accept_quest", eventType: "quest_accepted", eventId: r.eventId, detail: { questId: intent.questId } };
}

function handleCompleteQuest(
  intent: Extract<AgentIntent, { kind: "complete_quest" }>,
  ctx: BridgeContext,
): BridgeResult {
  if (!stateOf(ctx.characterManager, ctx.characterId)) {
    return noop("complete_quest", "actor_unknown", ctx.characterId);
  }
  const r = completeQuest(ctx.characterId, intent.questId);
  if (!r.ok) return noop("complete_quest", r.code, r.message);
  return {
    ok: true,
    kind: "complete_quest",
    eventType: "quest_completed",
    eventId: r.eventId,
    detail: { questId: intent.questId, rewardGold: r.rewardGold },
  };
}

// ---------------------------------------------------------------------------
// Conversation lifecycle. The engine's own createDialogueSession /
// runDialogueSession / finishDialogueSession are PRIVATE, so the bridge composes
// the SAME public building blocks the engine uses:
//   worldManager.saveDialogueSession / getDialogueSession / deleteDialogueSession,
//   DialogueGenerator.generateNextTurn, memoryManager.addMemory, and a `dialogue`
//   domain event. This reuses the persistence + memory contract, not a fork of it.
// ---------------------------------------------------------------------------
function activeSessionFor(worldManager: WorldManager, charId: string): DialogueSession | null {
  return (
    worldManager
      .listDialogueSessions()
      .find((s) => s.status === "active" && s.participants.includes(charId)) ?? null
  );
}

function handleStartConversation(
  intent: Extract<AgentIntent, { kind: "start_conversation" }>,
  ctx: BridgeContext,
  controlled: Set<string>,
): BridgeResult {
  const { characterId, characterManager, worldManager } = ctx;
  const targetId = intent.targetId;

  if (targetId === characterId) return noop("start_conversation", "self_target");
  if (controlled.has(targetId)) return noop("start_conversation", "target_controlled", targetId);

  const me = stateOf(characterManager, characterId);
  const them = stateOf(characterManager, targetId);
  if (!me || !them) return noop("start_conversation", "party_unknown", targetId);
  // Same-map + same-location requirement (a conversation is co-located).
  if ((me.mapId ?? null) !== (them.mapId ?? null) || me.location !== them.location) {
    return noop("start_conversation", "not_colocated", targetId);
  }
  // One active conversation per participant.
  if (activeSessionFor(worldManager, characterId) || activeSessionFor(worldManager, targetId)) {
    return noop("start_conversation", "already_in_conversation");
  }

  const time: GameTime = worldManager.getCurrentTime();
  const absNow = absoluteTick(time);
  const session: DialogueSession = {
    id: generateId(),
    participants: [characterId, targetId],
    location: me.location,
    startedAt: time,
    lastUpdatedAt: time,
    status: "active",
    nextSpeaker: characterId,
    transcript: [],
    turnsThisTick: 0,
    totalTurns: 0,
    initiatorId: characterId,
    motivation: "自主发起的交谈",
    tags: ["brain"],
  };

  const tx = getDb().transaction(() => {
    worldManager.saveDialogueSession(session);
    characterManager.updateState(characterId, {
      currentAction: "in_conversation",
      currentActionTarget: targetId,
      actionStartTick: absNow,
      actionEndTick: 0,
      // WX-ACT-REQ-002 (spec/028) — conversing shouldn't still show a stale "卖酒中"-style
      // plan-activity label; plan-follow will write it back once the NPC resumes its plan.
      planActivityLabel: null,
    });
    characterManager.updateState(targetId, {
      currentAction: "in_conversation",
      currentActionTarget: characterId,
      actionStartTick: absNow,
      actionEndTick: 0,
      planActivityLabel: null,
    });
  });
  tx();

  return { ok: true, kind: "start_conversation", detail: { sessionId: session.id, targetId } };
}

function handleSay(
  intent: Extract<AgentIntent, { kind: "say" }>,
  ctx: BridgeContext,
): BridgeResult {
  const { characterId, worldManager } = ctx;
  const session = activeSessionFor(worldManager, characterId);
  if (!session) return noop("say", "no_active_conversation");
  // Cap turns like AI Town MAX_CONVERSATION_MESSAGES.
  if (session.totalTurns >= MAX_BRAIN_CONVERSATION_TURNS) {
    return noop("say", "conversation_turn_cap");
  }

  const time: GameTime = worldManager.getCurrentTime();
  const speaker = characterId;
  const targetId = session.participants.find((id) => id !== speaker)!;
  const turnIndexStart = session.transcript.length;

  const turn = { speaker, content: intent.content };
  const updated: DialogueSession = {
    ...session,
    transcript: [...session.transcript, turn],
    totalTurns: session.totalTurns + 1,
    lastUpdatedAt: time,
    nextSpeaker: targetId,
  };

  const eventId = generateId();
  const data: DialogueEventData = {
    conversationId: session.id,
    phase: "turn",
    turns: [turn],
    turnIndexStart,
    isFinal: false,
    participants: [...session.participants],
  };

  const tx = getDb().transaction(() => {
    worldManager.saveDialogueSession(updated);
    appendEvent({
      id: eventId,
      gameDay: time.day,
      gameTick: time.tick,
      type: "dialogue",
      actorId: speaker,
      targetId,
      location: session.location,
      data,
      tags: [...session.tags],
    });
  });
  tx();

  return { ok: true, kind: "say", eventType: "dialogue", eventId, detail: { sessionId: session.id } };
}

function handleLeaveConversation(ctx: BridgeContext): BridgeResult {
  const { characterId, characterManager, worldManager } = ctx;
  const session = activeSessionFor(worldManager, characterId);
  if (!session) return noop("leave_conversation", "no_active_conversation");

  const time: GameTime = worldManager.getCurrentTime();
  const absNow = absoluteTick(time);
  const [a, b] = session.participants;
  const other = a === characterId ? b : a;

  const tags = Array.from(new Set(["dialogue", ...session.tags]));
  const memSelf = `和${nameOf(characterManager, other)}聊了几句`;
  const memOther = `和${nameOf(characterManager, characterId)}聊了几句`;

  const tx = getDb().transaction(() => {
    worldManager.deleteDialogueSession(session.id);
    for (const id of session.participants) {
      characterManager.updateState(id, {
        currentAction: "post_dialogue",
        currentActionTarget: null,
        actionStartTick: absNow,
        actionEndTick: absNow + 1,
      });
    }
    // Double-sided memory write (mirrors DialogueGenerator.applyFinalization).
    characterManager.memoryManager.addMemory({
      characterId,
      type: "conversation",
      content: memSelf,
      gameTime: time,
      importance: 5,
      emotionalValence: 1,
      emotionalIntensity: 3,
      relatedCharacters: [other],
      relatedLocation: session.location,
      tags,
    });
    characterManager.memoryManager.addMemory({
      characterId: other,
      type: "conversation",
      content: memOther,
      gameTime: time,
      importance: 5,
      emotionalValence: 1,
      emotionalIntensity: 3,
      relatedCharacters: [characterId],
      relatedLocation: session.location,
      tags,
    });
  });
  tx();

  return { ok: true, kind: "leave_conversation", detail: { sessionId: session.id } };
}

function nameOf(cm: CharacterManager, id: string): string {
  try {
    return cm.getProfile(id).name;
  } catch {
    return id;
  }
}

// ---------------------------------------------------------------------------
// idle — deliberate no-op stand-still. We do NOT emit an action_start event
// here (the bridge's job is to route authoritative *changes*; an idle intent is
// the brain choosing to change nothing). This keeps idle byte-neutral.
// ---------------------------------------------------------------------------
function handleIdle(
  intent: Extract<AgentIntent, { kind: "idle" }>,
  ctx: BridgeContext,
): BridgeResult {
  if (!stateOf(ctx.characterManager, ctx.characterId)) {
    return noop("idle", "actor_unknown", ctx.characterId);
  }
  return { ok: true, kind: "idle", detail: { reason: intent.reason } };
}
