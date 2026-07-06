// server/src/agent-brain/step.ts
//
// WX-BRAIN-REQ-005 — the ONE gated tick step that composes the four Wave 2 brain
// modules (decision / conversation / memory / bridge) into a single per-tick pass,
// mirroring the sibling deterministic autonomy steps stepAiNeeds / stepAiCombat.
//
// Architecture is LOCKED to "co-existence" (并存): this step drives only free-roam
// movement and autonomous conversation. needs / combat / quest keep their EXISTING
// deterministic steps untouched. The brain NEVER writes authoritative state — every
// state change is routed through the bridge (dispatchIntent), which reuses WorldX's
// existing commands / rules / single-transaction + domain events (WX-SEC-REQ-001).
//
// Gating (WX-BRAIN-AC-005):
//  - Gated on env WX_AGENT_BRAIN. Default OFF. When OFF this is a COMPLETE no-op:
//    it returns BEFORE reading any state or iterating any agent, so the baseline
//    stays byte-identical (zero events, zero writes, zero observable effect).
//  - When ON: for each non-controlled AI, assemble a DecisionInput from authoritative
//    state, call decide(), and route the resulting intent through the bridge. Actions
//    are globally bounded by maxBrainActionsPerTick. Controlled characters are excluded
//    (self-read of listControlledCharacterIds, like the sibling steps).
//  - try/catch at the top + around each brain module call: a brain failure NEVER
//    breaks the tick.
//  - Offline-deterministic: decide() runs its seeded fallback offline; conversation
//    turns fall back to deterministic placeholder lines. No network, no unseeded RNG.
//
// This step is async (awaited by simulateTick) because decide() and the conversation
// lifecycle are async; the sibling sync steps stepAiNeeds/stepAiCombat are unaffected.
//
// Design provenance: the free-agent behaviour model (wander vs. invite, autonomous
// multi-turn conversation) is adapted from a16z AI Town (MIT). Only the design is
// ported; this composition file is WorldX-specific glue. See ADR-0014 / spec/014.

import { appContext } from "../services/app-context.js";
import {
  getCharacterPosition,
  getCharacterMapId,
  listControlledCharacterIds,
} from "../store/character-state-store.js";
import { absoluteTick } from "../utils/time-helpers.js";
import type { GameTime } from "../types/index.js";
import type { CharacterManager } from "../core/character-manager.js";
import type { WorldManager } from "../core/world-manager.js";
import type { DialogueGenerator } from "../simulation/dialogue-generator.js";

import { decide, type DecideDeps, MAX_CONCURRENT_BRAIN_CONVERSATIONS } from "./decision/index.js";
import type { DecisionInput, PerceivedPeer } from "./decision/index.js";
import { getRelationship } from "../store/relationship-store.js";
import {
  dialogueAcceptModifier,
  cooldownModifier,
  type RelationshipLabel,
} from "../core/relationship.js";
import { moodForCharacter, effectiveThresholds } from "../core/mood.js";
import { thresholdModifierSumFor } from "../core/trait-library.js";
import { dispatchIntent, type BridgeContext } from "./bridge/index.js";
import {
  runAutonomousConversation,
  MAX_CONVERSATION_MESSAGES,
  type RelatedMemory,
  type TurnGenerator,
} from "./conversation/index.js";
import {
  retrieveMemories,
  reflect,
  shouldReflect,
  type ReflectionStatement,
} from "./memory/index.js";
import type { MemoryManager } from "../core/memory-manager.js";
import type { MemoryEntry } from "../types/index.js";
import type { AgentIntent } from "./intent-schema.js";
import {
  ensureDailyPlan,
  shouldDeliberate,
  planFollowMove,
  emitPlanSegmentEvents,
  mapBoundsOf,
} from "./planning-step.js";
import type { DailyPlanClient } from "./planning/index.js";

/** Default global cap on brain actions per tick (bounded work, WX-BRAIN-AC-005). */
export const DEFAULT_MAX_BRAIN_ACTIONS_PER_TICK = 8;

/** How many memories to retrieve when injecting related memories into a start prompt. */
const MEMORY_INJECTION_TOP_K = 3;

/** Importance written to reflection insight memories (AI Town default for insights). */
const REFLECTION_INSIGHT_IMPORTANCE = 7;

/** Tag that marks a reflection-boundary memory (tag-isolated from sim-engine reflections). */
const BRAIN_REFLECTION_TAG = "brain_reflection";

/** Debug channel — mirrors intent-bridge's gated debug() (never an empty catch). */
const DEBUG = process.env.WX_BRAIN_DEBUG === "1";
function debug(...args: unknown[]): void {
  if (DEBUG) console.debug("[StepAiBrain]", ...args);
}

/** Gate check — the brain is OFF unless WX_AGENT_BRAIN is exactly "1". */
export function isBrainEnabled(): boolean {
  return process.env.WX_AGENT_BRAIN === "1";
}

/** Minimal character/world dependency surface (defaults to the global appContext). */
interface CharManagerLike {
  getState(id: string): { mapId?: string | null; location: string };
  getProfile(id: string): { id: string; name: string; traits?: string[] };
}
interface WorldManagerLike {
  getCurrentTime(): GameTime;
  getWorldSize(): { width: number; height: number } | null;
}

/**
 * Optional online reflection client (WX-BRAIN-REQ-008). PRESENCE gates the online
 * reflection path, mirroring how `decideDeps.llmClient` gates the online decision path:
 * omitted (the offline / deterministic default) → `reflect(statements, [])` runs the
 * pure gate ONLY, produces no insights, and writes NOTHING. When supplied, the client
 * is asked for the raw reflection JSON and each validated insight is written back as a
 * `reflection` memory tagged `brain_reflection`. MUST NOT throw (a throw degrades to
 * the offline "no insights" outcome).
 */
export interface ReflectionClient {
  /**
   * Produce the raw reflection output for the given agent + numbered statements. May
   * return a JSON string or an already-parsed `[{insight, statementIds}]` value; both
   * are tolerated by `reflect`. Returning null / [] → no insights written.
   */
  reflect(params: {
    characterId: string;
    name: string;
    statements: ReflectionStatement[];
  }): Promise<unknown> | unknown;
}

export interface StepAiBrainOpts {
  /** Global cap on brain actions this tick. Default 8. */
  maxBrainActionsPerTick?: number;
  characterManager?: CharacterManager;
  worldManager?: WorldManager;
  /** Optional real-LLM deps; omitted / offline → deterministic seeded fallback. */
  decideDeps?: DecideDeps;
  /** Needed only for LLM-driven `say`; omit for the deterministic conversation path. */
  dialogueGenerator?: DialogueGenerator;
  /**
   * Optional LLM turn generator for autonomous conversation. Omitted → the lifecycle's
   * deterministic offline placeholder lines. Injected → each turn's assembled prompt
   * (which now carries the initiator's retrieved related memories) is handed to it.
   */
  conversationTurnGenerator?: TurnGenerator;
  /**
   * Optional online reflection client (WX-BRAIN-REQ-008). Omitted → offline, no LLM
   * call, no insight memories written. Presence enables the online reflection path.
   */
  reflectionClient?: ReflectionClient;
  /**
   * Optional online daily-plan personalisation client (WX-PLAN-REQ-002). Omitted → offline
   * deterministic template plan (no LLM). Present → ONE `daily_plan` call per NPC per game day,
   * validated + fallback-safe (LLM may reword/reorder, never invent locations).
   */
  dailyPlanClient?: DailyPlanClient;
  /** Deterministic seed base (mixed with tick + agent id). Default derived from tick. */
  seedBase?: number;
}

export interface StepAiBrainResult {
  /** Whether the step ran at all (false when the gate is OFF). */
  enabled: boolean;
  /** Agents that produced a persisted free-roam move. */
  moved: string[];
  /** Agents that initiated an autonomous conversation. */
  conversed: string[];
  /** Total bridge-applied actions this tick (bounded ≤ maxBrainActionsPerTick). */
  actions: number;
  /** Reflection insight memories written back this tick (online path only). */
  reflectionsWritten: number;
  /**
   * WX-PLAN-REQ-005 — agents that spent this tick on FREE plan-follow (wake gate said
   * "don't deliberate"). The simulation engine skips these in its own per-tick
   * reactive_decision wave (the wake-up throttle extends to the engine's DecisionMaker).
   * Agents the loop never evaluated (budget exhausted) are NOT listed — they keep their
   * legacy behaviour. Empty when the gate is off (engine then filters nothing).
   */
  throttled: string[];
}

const EMPTY_DISABLED: StepAiBrainResult = {
  enabled: false,
  moved: [],
  conversed: [],
  actions: 0,
  reflectionsWritten: 0,
  throttled: [],
};

/** Deterministic per-agent seed derived from a tick-derived base and the agent id. */
function seedFor(base: number, id: string): number {
  let h = base >>> 0;
  for (let i = 0; i < id.length; i++) {
    h = (Math.imul(h, 31) + id.charCodeAt(i)) | 0;
  }
  return h >>> 0;
}

/**
 * WX-BRAIN-REQ-005 — the gated brain tick step.
 *
 * SA-8 wires ONE `await` call to this into SimulationEngine.simulateTick between
 * stepAiCombat and reconcileDialogueSessions. When the gate is OFF it returns
 * immediately with zero effect (baseline byte-identical). When ON it drives free-roam
 * + autonomous chat for non-controlled agents, bounded and never throwing.
 *
 * @param aiIds candidate character ids (caller passes all; this fn excludes controlled + sorts).
 */
export async function stepAiBrain(
  aiIds: string[],
  opts: StepAiBrainOpts = {},
): Promise<StepAiBrainResult> {
  // GATE (default OFF): return BEFORE any state read / iteration so the step is a
  // complete no-op and the baseline stays byte-identical (WX-BRAIN-AC-005 / R2).
  if (!isBrainEnabled()) return EMPTY_DISABLED;

  const moved: string[] = [];
  const conversed: string[] = [];
  const throttled: string[] = [];
  let actions = 0;
  let reflectionsWritten = 0;
  // WX-PLAN-REQ-014 (spec/019) — town-wide cap on conversations OPENED this tick (distinct from
  // `budget`, which caps total bridge-applied actions). Once this many start_conversation
  // intents have been opened, any further one is downgraded to idle for the rest of the tick —
  // the NPC keeps its normal move_to/plan-follow behaviour and may retry later.
  let conversationsOpenedThisTick = 0;

  try {
    const cm = (opts.characterManager ?? appContext.characterManager) as unknown as CharManagerLike;
    const wm = (opts.worldManager ?? appContext.worldManager) as unknown as WorldManagerLike;
    const realCm = (opts.characterManager ?? appContext.characterManager) as CharacterManager;
    const realWm = (opts.worldManager ?? appContext.worldManager) as WorldManager;
    const memoryManager = realCm.memoryManager;

    let budget = Math.max(
      0,
      Math.floor(opts.maxBrainActionsPerTick ?? DEFAULT_MAX_BRAIN_ACTIONS_PER_TICK),
    );
    if (budget <= 0) return { enabled: true, moved, conversed, actions, reflectionsWritten, throttled };

    const controlled = new Set(listControlledCharacterIds());
    const time = wm.getCurrentTime();
    // Non-controlled NPCs that produced any action this tick (candidates for reflection).
    const acted = new Set<string>();
    const absNow = absoluteTick(time);
    // now(ms) — the harness stubs Date.now to a constant offline, keeping this pure.
    const nowMs = Date.now();
    const seedBase = (opts.seedBase ?? (absNow * 2654435761)) >>> 0;

    // Deterministic order (like the sibling steps), controlled excluded.
    const candidates = [...aiIds]
      .sort((a, b) => a.localeCompare(b))
      .filter((id) => !controlled.has(id));

    // Snapshot each candidate's authoritative map/location/position ONCE for this tick,
    // so peer perception is a stable pure input to decide().
    interface Snap {
      id: string;
      name: string;
      mapId: string | null;
      location: string;
      x: number;
      y: number;
    }
    const snaps: Snap[] = [];
    for (const id of candidates) {
      const st = stateOf(cm, id);
      if (!st) continue;
      const pos = getCharacterPosition(id);
      snaps.push({
        id,
        name: nameOf(cm, id),
        mapId: getCharacterMapId(id) ?? st.mapId ?? null,
        location: st.location,
        x: pos?.x ?? 0,
        y: pos?.y ?? 0,
      });
    }

    const worldSize = wm.getWorldSize();
    // Global interior bounds for wander destinations (single-map worlds). Multi-map worlds
    // have NO global worldSize → per-NPC bounds below (WX-PLAN-REQ-009: the old 32×32 guess
    // sent every NPC to the map origin on structure-play).
    const globalBounds = {
      width: Math.max(3, worldSize?.width ?? 32),
      height: Math.max(3, worldSize?.height ?? 32),
    };

    for (const self of snaps) {
      if (budget <= 0) break;

      // Same-map peers (multi-map scoping mirrors the perceiver / needs-ai).
      // WX-REL-REQ-007 (spec/031 §3) — look up the relationship label ONCE per peer here
      // and derive `cooldownMultiplier` from it, so `findConversationCandidate`'s per-pair
      // cooldown check doesn't need a second relationship-store query. Any lookup failure
      // degrades to `undefined` (→ findConversationCandidate treats it as 1.0, i.e. the
      // pre-existing flat-cooldown behaviour — WX-REL-AC-007c).
      const peers: PerceivedPeer[] = snaps
        .filter((o) => o.id !== self.id && (o.mapId ?? null) === (self.mapId ?? null))
        .map((o) => {
          let cooldownMultiplier: number | undefined;
          try {
            const label = getRelationship(self.id, o.id).label as RelationshipLabel;
            cooldownMultiplier = cooldownModifier(label);
          } catch {
            cooldownMultiplier = undefined;
          }
          return { characterId: o.id, x: o.x, y: o.y, controlled: false, cooldownMultiplier };
        });

      // WX-PLAN-REQ-009 — per-NPC bounds: the NPC's OWN map size when known (multi-map),
      // else the global size. Only reached when the brain gate is ON (baseline untouched).
      const bounds = mapBoundsOf(realWm, self.id) ?? globalBounds;

      // WX-MOOD-REQ-002（spec/031 §4，中度阈值）—— this agent's OWN mood, computed from its
      // real memories via the current game time. `thresholdModifierSum` is now wired to this
      // agent's real traits via `thresholdModifierSumFor(profile.traits)` (mirrors the
      // already-live usage in dialogue-generator.ts); a profile with no/empty traits sums to
      // 0, matching the prior hardcoded behaviour byte-for-byte. Any failure degrades to
      // `undefined` so a mood computation error never blocks/changes this agent's decision
      // (mirrors the relationship lookup's try/catch just above / below in this same file).
      let moodBelowMajorThreshold: boolean | undefined;
      try {
        const mood = moodForCharacter(self.id, time);
        const traits = cm.getProfile(self.id).traits;
        const thresholds = effectiveThresholds(thresholdModifierSumFor(traits));
        moodBelowMajorThreshold = mood < thresholds.major;
      } catch {
        moodBelowMajorThreshold = undefined;
      }

      const input: DecisionInput = {
        selfId: self.id,
        selfX: self.x,
        selfY: self.y,
        selfControlled: false, // controlled already excluded from `candidates`
        bounds,
        peers,
        now: nowMs,
        seed: seedFor(seedBase, self.id),
        // WX-PLAN-REQ-014 × WX-REL-REQ-002 接线：关系标签 → 邀请接受率修正
        // （朋友 +0.15 / 仇人 -0.6 / 恋人 +0.25，其余 0）。只读查询、失败回 0，绝不破坏 tick。
        acceptModifier: (a, b) => {
          try {
            return dialogueAcceptModifier(getRelationship(a, b).label as RelationshipLabel);
          } catch {
            return 0;
          }
        },
        moodBelowMajorThreshold,
      };

      const ctx: BridgeContext = {
        characterId: self.id,
        characterManager: realCm,
        worldManager: realWm,
        dialogueGenerator: opts.dialogueGenerator,
      };

      // WX-PLAN-REQ-002 — ensure today's DailyPlan exists (idempotent per NPC per game day;
      // offline template, or one env-gated `daily_plan` personalisation call when a client is
      // injected). Never throws → returns null on failure and we degrade to the old decision.
      const planResult = await ensureDailyPlan(
        self.id,
        realCm,
        realWm,
        time,
        opts.dailyPlanClient,
      );

      // WX-PLAN-REQ-010 — segment-boundary events (action_start/action_end with
      // data.actionType="plan_segment") feed the diary's schedule section. No-op unless the
      // NPC's current plan segment changed this tick. Never throws.
      emitPlanSegmentEvents(self.id, realCm, realWm, time);

      // WX-PLAN-REQ-005 — the wake-up gate. When the NPC is NOT at a plan boundary and not
      // interrupted, it stays on FREE plan-follow (no decide() call → no LLM deliberation this
      // tick). At a boundary it deliberates (decide may still choose to converse). If no plan
      // resolved, we always deliberate (safe fallback to the pre-planning behaviour).
      const perceptionSeed = seedFor(seedBase ^ 0x9e3779b9, self.id);
      const deliberate = !planResult || shouldDeliberate(self.id, time, realWm);

      let intent: AgentIntent;
      if (!deliberate) {
        // WX-PLAN-AC-005.5 — free tick: the engine's own per-tick reactive_decision wave
        // skips this NPC too (the wake-up throttle extends to DecisionMaker).
        throttled.push(self.id);
        // Free tick: plan-follow move (per-map, walkable-validated; unresolvable target →
        // stay-in-area roam around the current position — never a degenerate coordinate,
        // WX-PLAN-REQ-009). Only when even that is impossible do we use the legacy decision.
        const planMove = planFollowMove(self.id, time, realWm, perceptionSeed);
        if (planMove) {
          intent = planMove;
        } else {
          try {
            intent = await decide(input, opts.decideDeps);
          } catch {
            intent = { kind: "idle", reason: "decide failed" };
          }
        }
      } else {
        try {
          intent = await decide(input, opts.decideDeps);
        } catch {
          intent = { kind: "idle", reason: "decide failed" };
        }
        // WX-PLAN-REQ-003 — a plain move/idle from decide() is replaced by the plan-follow
        // move so the NPC heads to its current segment's place instead of random wander.
        // start_conversation is preserved (social behaviour is unchanged by planning).
        if (planResult && (intent.kind === "move_to" || intent.kind === "idle")) {
          const planMove = planFollowMove(self.id, time, realWm, perceptionSeed);
          if (planMove) intent = planMove;
        }
      }

      if (intent.kind === "start_conversation" && conversationsOpenedThisTick >= MAX_CONCURRENT_BRAIN_CONVERSATIONS) {
        // WX-PLAN-REQ-014 — town-wide concurrency cap reached: downgrade to idle rather than
        // open a 3rd+ simultaneous session this tick. Not a bridge no-op (no dispatch at all),
        // so it costs neither budget nor an action — the NPC simply stays on its existing
        // move_to/plan-follow track and may attempt the invite again on a later tick.
        debug(`start_conversation downgraded to idle: concurrency cap ${MAX_CONCURRENT_BRAIN_CONVERSATIONS} reached`);
        intent = { kind: "idle", reason: "town-wide conversation concurrency cap reached" };
      }

      if (intent.kind === "start_conversation") {
        const target = snaps.find((o) => o.id === intent.targetId);
        // Open the session via the bridge (creates the DialogueSession + marks both).
        const opened = dispatchIntent(intent, ctx);
        if (!opened.ok || !target) continue;
        conversationsOpenedThisTick++;
        budget--;
        actions++;
        conversed.push(self.id);
        acted.add(self.id);

        // WX-BRAIN-REQ-007 — retrieve the initiator's memories relevant to this invitee
        // and location BEFORE driving the conversation, so the start/continue prompts'
        // related-memories section is populated (offline keyword-degrade path, zero fetch,
        // never throws → degrades to []).
        const memories = await retrieveRelatedMemories(
          memoryManager,
          self,
          target,
          time,
        );

        // Drive the autonomous multi-turn lifecycle to produce transcript lines, then
        // replay each as a `say` intent (existing `dialogue` events) and end with
        // `leave_conversation` (double-sided memory write via the bridge).
        const before = budget;
        budget = await driveConversation(
          self,
          target,
          ctx,
          realWm,
          time,
          budget,
          memories,
          opts.conversationTurnGenerator,
        );
        actions += before - budget;
        continue;
      }

      // move_to / idle (and any other kind) → single bridge dispatch.
      const res = dispatchIntent(intent, ctx);
      if (res.ok) {
        actions++;
        budget--;
        acted.add(self.id);
        if (res.kind === "move_to") moved.push(self.id);
      }
    }

    // WX-BRAIN-REQ-008 — reflection check for every non-controlled NPC that acted this
    // tick. Offline (no reflectionClient) runs the pure gate ONLY (no LLM, no writes);
    // online writes each validated insight back as a `reflection` / `brain_reflection`
    // memory. Never throws (a per-agent failure is logged at debug, not swallowed silently).
    for (const self of snaps) {
      if (!acted.has(self.id)) continue;
      reflectionsWritten += await maybeReflect(memoryManager, self, time, opts.reflectionClient);
    }
  } catch (err) {
    // A brain failure must never break the tick.
    console.error("[SimEngine] Autonomous brain step error:", err);
  }

  return { enabled: true, moved, conversed, actions, reflectionsWritten, throttled };
}

/**
 * Drive one autonomous conversation the brain already opened between `self` and
 * `target`. Uses the conversation lifecycle module to produce a bounded transcript
 * (≥2, ≤ MAX_CONVERSATION_MESSAGES turns), then replays each line through the bridge
 * as `say` (emitting the existing `dialogue` events) and ends with `leave_conversation`
 * (double-sided memory write via the bridge). Returns the remaining budget.
 */
async function driveConversation(
  self: { id: string; name: string; location: string },
  target: { id: string; name: string },
  ctx: BridgeContext,
  wm: WorldManager,
  time: GameTime,
  budget: number,
  memories: RelatedMemory[],
  turnGenerator?: TurnGenerator,
): Promise<number> {
  void wm; // world manager currently unused here; kept for signature stability.
  let remaining = budget;
  try {
    const outcome = await runAutonomousConversation(
      {
        initiator: { id: self.id, name: self.name },
        invitee: { id: target.id, name: target.name },
        gameTime: time,
        nowMs: Date.now(),
        location: self.location,
        acceptRoll: 0, // deterministic accept offline
        // WX-BRAIN-REQ-007 — the retrieved related memories flow into the start/continue
        // prompts' related-memories section (only observable via an injected turnGenerator).
        memories,
        generateTurn: turnGenerator,
      },
      // The bridge's leave_conversation writes the authoritative both-party memories,
      // so we hand the lifecycle a no-op writer to avoid double memory rows; the
      // lifecycle still produces the transcript we replay as `say` turns.
      { addMemory: () => undefined },
    );

    if (outcome.started) {
      const lines = outcome.transcript.slice(0, MAX_CONVERSATION_MESSAGES);
      for (const line of lines) {
        if (remaining <= 0) break;
        // Route each `say` from the actual speaker's context (only the two
        // participants ever speak).
        const speakerCtx: BridgeContext =
          line.speaker === self.id ? ctx : { ...ctx, characterId: target.id };
        const say: AgentIntent = { kind: "say", content: line.content };
        const r = dispatchIntent(say, speakerCtx);
        if (r.ok) remaining--;
      }
    }

    // End the conversation (double-sided memory write via the bridge).
    if (remaining > 0) {
      const left = dispatchIntent({ kind: "leave_conversation" }, ctx);
      if (left.ok) remaining--;
    }
  } catch (err) {
    console.error("[SimEngine] Autonomous conversation drive error:", err);
    // Best-effort: end any dangling session so it does not wedge participants.
    try {
      dispatchIntent({ kind: "leave_conversation" }, ctx);
    } catch {
      /* root cause already logged above; nothing more to do */
    }
  }
  return remaining;
}

function stateOf(
  cm: CharManagerLike,
  id: string,
): { mapId: string | null; location: string } | null {
  try {
    const s = cm.getState(id);
    return { mapId: s.mapId ?? null, location: s.location };
  } catch {
    return null;
  }
}

function nameOf(cm: CharManagerLike, id: string): string {
  try {
    return cm.getProfile(id).name;
  } catch {
    return id;
  }
}

/**
 * WX-BRAIN-REQ-007 — retrieve the initiator's related memories for a conversation with
 * `target` at `self.location`, mapped to the prompt's RelatedMemory[] shape.
 *
 *  - queryText = "<invitee name> <location>" (natural-language query for the vector path).
 *  - contextKeywords / relatedCharacterIds / relatedLocation scope the offline keyword
 *    degrade path (topK=3, zero network).
 *  - `mentionsOther` is true when the memory's relatedCharacters includes the invitee id.
 *  - NEVER throws: any retrieval failure degrades to [] (logged at debug — not an empty
 *    catch) so the conversation still proceeds (AC-BRAIN-007 / R4).
 */
async function retrieveRelatedMemories(
  memoryManager: MemoryManager,
  self: { id: string; location: string },
  target: { id: string; name: string },
  time: GameTime,
): Promise<RelatedMemory[]> {
  try {
    const result = await retrieveMemories({
      memoryManager,
      characterId: self.id,
      currentTime: time,
      queryText: `${target.name} ${self.location}`,
      contextKeywords: [target.name, self.location].filter((s) => s.length > 0),
      relatedCharacterIds: [target.id],
      relatedLocation: self.location,
      topK: MEMORY_INJECTION_TOP_K,
    });
    return result.memories.map((m) => ({
      description: m.content,
      mentionsOther: (m.relatedCharacters ?? []).includes(target.id),
    }));
  } catch (err) {
    // Degrade to no memories; the conversation continues (WX-BRAIN-AC-007 / R4).
    debug("memory retrieval failed (degraded to []):", (err as Error)?.message ?? err);
    return [];
  }
}

/**
 * WX-BRAIN-REQ-008 — reflection check for one acted NPC this tick.
 *
 * Statements = all of the NPC's memories AFTER its most recent `brain_reflection`-tagged
 * memory (tag-isolated from the sim-engine's own reflections). If their accumulated
 * importance does not exceed REFLECTION_IMPORTANCE_THRESHOLD → no reflection.
 *
 * Offline (no `reflectionClient`): `reflect(statements, [])` runs the pure gate only —
 * insights is empty → NOTHING is written (deterministic; baseline safe). Online: the
 * client returns raw reflection JSON, `reflect` validates it, and each insight is written
 * back via `memoryManager.addMemory` as a `reflection` memory tagged `brain_reflection`
 * (importance 7). Never throws (a failure is logged at debug → treated as no insights).
 *
 * @returns number of insight memories written back.
 */
async function maybeReflect(
  memoryManager: MemoryManager,
  self: { id: string; name: string; location: string },
  time: GameTime,
  reflectionClient?: ReflectionClient,
): Promise<number> {
  try {
    const newMemories = memoriesSinceLastReflection(memoryManager, self.id);
    const statements: ReflectionStatement[] = newMemories.map((m) => ({
      description: m.content,
      importance: m.importance,
    }));

    // Pure gate — cheap short-circuit that also proves the offline "no call" path.
    if (!shouldReflect(statements)) return 0;

    // Offline / deterministic: run the pure reflection with no LLM output → no insights,
    // no writes (WX-BRAIN-AC-008 / R3). This mirrors decide()'s presence-based gate.
    if (!reflectionClient) {
      reflect(statements, []); // gate-only; insights guaranteed empty → nothing to write.
      return 0;
    }

    // Online: ask the client for raw reflection output, validate via the pure reflect().
    let raw: unknown = [];
    try {
      raw = await reflectionClient.reflect({
        characterId: self.id,
        name: self.name,
        statements,
      });
    } catch (err) {
      debug("reflection client failed (no insights):", (err as Error)?.message ?? err);
      return 0;
    }

    const { insights } = reflect(statements, raw);
    let written = 0;
    for (const ins of insights) {
      memoryManager.addMemory({
        characterId: self.id,
        type: "reflection",
        content: ins.insight,
        gameTime: time,
        importance: REFLECTION_INSIGHT_IMPORTANCE,
        emotionalValence: 0,
        emotionalIntensity: 3,
        relatedCharacters: [],
        relatedLocation: self.location,
        tags: ["reflection", BRAIN_REFLECTION_TAG],
      });
      written++;
    }
    return written;
  } catch (err) {
    debug("reflection check failed (skipped):", (err as Error)?.message ?? err);
    return 0;
  }
}

/**
 * The NPC's memories accumulated AFTER its most recent `brain_reflection`-tagged memory,
 * in chronological order. If there has never been a brain reflection, ALL memories count.
 * Uses only the MemoryManager public API (getRecentMemories, newest-first) so the module
 * never reaches into the DB directly.
 */
function memoriesSinceLastReflection(
  memoryManager: MemoryManager,
  characterId: string,
): MemoryEntry[] {
  // Generous limit: reflection windows are bounded by the >500 importance gate long
  // before this cap; this simply avoids an unbounded fetch.
  const recentNewestFirst = memoryManager.getRecentMemories(characterId, 500);
  // Convert to chronological (oldest → newest) so "after the last reflection" is a suffix.
  const chronological = [...recentNewestFirst].reverse();

  let lastReflectionIdx = -1;
  for (let i = 0; i < chronological.length; i++) {
    if ((chronological[i].tags ?? []).includes(BRAIN_REFLECTION_TAG)) {
      lastReflectionIdx = i;
    }
  }
  return chronological.slice(lastReflectionIdx + 1);
}
