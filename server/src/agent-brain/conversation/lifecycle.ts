// server/src/agent-brain/conversation/lifecycle.ts
//
// Autonomous conversation lifecycle: nearby → invite → walk-up → multi-turn → end →
// write BOTH parties' memories. Ported behaviour from a16z AI Town's agent brain.
//
// Source: github.com/a16z-infra/ai-town — convex/aiTown/agent.ts + convex/agent/
// conversation.ts + convex/agent/memory.ts (MIT License). Copyright (c) a16z.
// Licensed under the MIT License. Only the *design* (invite/accept flow, prompt
// dispatch order, conversation-memory write) is ported; the Convex scheduler /
// vectorSearch / ctx.db are replaced by injected WorldX ports so the module stays
// offline-safe and never touches authoritative state directly (WX-SEC-REQ-001).
//
// Requirement: WX-BRAIN-REQ-002. Spec: spec/014. AC: WX-BRAIN-AC-002.
//
// This module is the entrypoint SA-8 drives from `stepAiBrain`. It:
//   * selects a nearest eligible NON-controlled candidate (controlled chars excluded),
//   * runs the invite → walkingOver → participating → left FSM,
//   * generates a bounded number of turns (≥2, ≤8) via an injected turn generator
//     (offline deterministic fallback when no LLM is available — never throws),
//   * writes ONE conversation memory for EACH participant via memoryManager.addMemory.
//
// It NEVER writes authoritative state itself beyond the two memory rows; the caller
// (SA-8) owns dialogue-session persistence + emitting `dialogue` events.

import type { GameTime } from "../../types/index.js";
import {
  buildStartPrompt,
  buildContinuePrompt,
  buildLeavePrompt,
  type AssembledPrompt,
  type ConversationMessage,
  type ConversationPromptData,
} from "./prompts.js";
import {
  createConversation,
  stepConversation,
  shouldLeave,
  requestLeave,
  recordTurn,
  MAX_CONVERSATION_MESSAGES,
  PLAYER_CONVERSATION_COOLDOWN,
  type ConversationState,
} from "./fsm.js";

/** Minimal view of a participant the lifecycle needs. */
export interface ConversationParticipant {
  id: string;
  name: string;
  /** Same-map scoping id (only same-map peers are candidates). */
  mapId?: string | null;
  /** Grid/pixel coordinate for distance-based candidate selection. */
  x?: number;
  y?: number;
  /** Identity + conversation plan (AI Town agentDescription). Null → uncharacterised. */
  identity?: string;
  plan?: string;
}

/**
 * The subset of WorldX's MemoryManager the lifecycle calls. We only ever call
 * addMemory (memory retrieval is owned by SA-6). Kept as a narrow port so the
 * module is unit-testable with a fake and never reaches into the DB directly.
 */
export interface MemoryWriter {
  addMemory(params: {
    characterId: string;
    type: "conversation";
    content: string;
    gameTime: GameTime;
    importance: number;
    emotionalValence: number;
    emotionalIntensity: number;
    relatedCharacters?: string[];
    relatedLocation?: string;
    tags?: string[];
  }): unknown;
}

/**
 * Injected turn generator. Given an assembled prompt, returns the next line of
 * dialogue. In production this wraps WorldX's LLMClient; offline it is omitted and
 * the deterministic fallback (below) is used instead. MUST NOT throw.
 */
export type TurnGenerator = (prompt: AssembledPrompt) => Promise<string> | string;

/** How the lifecycle records the last per-pair conversation end time (real ms). */
export type PairCooldownLookup = (aId: string, bId: string) => number | null;

/** Options for one autonomous-conversation run. */
export interface RunConversationOptions {
  initiator: ConversationParticipant;
  invitee: ConversationParticipant;
  gameTime: GameTime;
  /** Real "now" in ms (for the ...toLocaleString() prompt lines + cooldowns). */
  nowMs: number;
  location: string;
  /** Related memory descriptions (from SA-6 retrieval); [] offline. */
  memories?: { description: string; mentionsOther?: boolean }[];
  /** Real ms of the last time these two chatted (per-pair cooldown), or null. */
  lastConversationMs?: number | null;
  /** Deterministic invite-accept roll in [0,1). Defaults to 0 (always accept). */
  acceptRoll?: number;
  /** Whether the invitee is human-controlled (accept 100%). Defaults false. */
  inviteeIsHuman?: boolean;
  /** Grid distance between the two after walking over. Defaults 0 (adjacent). */
  distanceAfterWalk?: number;
  /** Optional LLM turn generator; omit for the deterministic offline fallback. */
  generateTurn?: TurnGenerator;
}

/** One recorded line in the produced transcript. */
export interface LifecycleTurn {
  speaker: string;
  content: string;
}

/** The outcome of a full autonomous-conversation run. */
export interface ConversationOutcome {
  /** Whether the invite was accepted and any turns happened. */
  started: boolean;
  finalStatus: ConversationState["status"];
  endReason?: string;
  transcript: LifecycleTurn[];
  /** The two memory rows written (one per participant), in participant order. */
  memoriesWritten: { characterId: string; content: string }[];
}

// --- candidate selection (AI Town findConversationCandidate) ---

/**
 * Pick the nearest eligible conversation candidate for `self`.
 * Eligibility mirrors AI Town: same map, not self, NOT within the per-pair
 * PLAYER_CONVERSATION_COOLDOWN, and — the WorldX addition — NOT a controlled
 * character (controlled chars must never be pulled into autonomous conversation,
 * WX-BRAIN-AC-002). Returns the nearest by Euclidean distance, or null.
 */
export function findConversationCandidate(params: {
  self: ConversationParticipant;
  others: ConversationParticipant[];
  controlledIds: Iterable<string>;
  nowMs: number;
  pairCooldown?: PairCooldownLookup;
}): ConversationParticipant | null {
  const { self, others, nowMs, pairCooldown } = params;
  const controlled = new Set(params.controlledIds);
  if (controlled.has(self.id)) return null; // controlled agent never initiates

  const eligible = others.filter((other) => {
    if (other.id === self.id) return false;
    if (controlled.has(other.id)) return false; // never pull in a controlled char
    if ((self.mapId ?? null) !== (other.mapId ?? null)) return false;
    const last = pairCooldown?.(self.id, other.id) ?? null;
    if (last !== null && nowMs < last + PLAYER_CONVERSATION_COOLDOWN) return false;
    return true;
  });

  if (eligible.length === 0) return null;

  const dist = (o: ConversationParticipant) => {
    const dx = (o.x ?? 0) - (self.x ?? 0);
    const dy = (o.y ?? 0) - (self.y ?? 0);
    return dx * dx + dy * dy;
  };

  return eligible
    .slice()
    .sort((a, b) => {
      const d = dist(a) - dist(b);
      if (d !== 0) return d;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; // stable tie-break by id
    })[0];
}

// --- deterministic offline fallback turn generator ---

/**
 * Deterministic placeholder line. Used when no LLM turn generator is injected
 * (offline / no key). It never throws, produces a bounded, reproducible line, and
 * varies by phase/speaker so the transcript reads as a real (if plain) exchange.
 */
function offlineTurn(
  phase: "start" | "continue" | "leave",
  speakerName: string,
  otherName: string,
  index: number,
): string {
  switch (phase) {
    case "start":
      return `${speakerName}：${otherName}，久违了。近来可好？`;
    case "leave":
      return `${speakerName}：时候不早，我先走一步，改日再叙。`;
    case "continue":
    default:
      return `${speakerName}：（第 ${index} 句）说来也巧，我也这么想。`;
  }
}

function buildPromptData(
  opts: RunConversationOptions,
  speaker: ConversationParticipant,
  other: ConversationParticipant,
): ConversationPromptData {
  return {
    player: { id: speaker.id, name: speaker.name },
    otherPlayer: { id: other.id, name: other.name },
    agent:
      speaker.identity !== undefined
        ? { identity: speaker.identity, plan: speaker.plan ?? "" }
        : null,
    otherAgent:
      other.identity !== undefined
        ? { identity: other.identity, plan: other.plan ?? "" }
        : null,
    lastConversation:
      opts.lastConversationMs != null ? new Date(opts.lastConversationMs) : null,
    conversationStarted: new Date(opts.nowMs),
    now: new Date(opts.nowMs),
    memories: opts.memories ?? [],
  };
}

function toHistory(
  transcript: LifecycleTurn[],
  byId: Record<string, ConversationParticipant>,
): ConversationMessage[] {
  return transcript.map((t) => {
    const author = byId[t.speaker];
    const other = Object.values(byId).find((p) => p.id !== t.speaker)!;
    return {
      authorId: author.id,
      authorName: author.name,
      recipientName: other.name,
      text: t.content,
    };
  });
}

/**
 * Run one complete autonomous conversation between `initiator` and `invitee`.
 *
 * Flow (AI Town): invite → (accept/reject) → walkingOver → participating →
 * multi-turn (alternating speakers, bounded ≥2 & ≤ MAX_CONVERSATION_MESSAGES) →
 * leave → write ONE conversation memory for EACH participant.
 *
 * Offline-safe: when `generateTurn` is omitted (or throws), a deterministic
 * placeholder line is used. The function NEVER throws; a rejected invite returns
 * `started: false` with no memories.
 *
 * The caller (SA-8) is responsible for persisting the dialogue session + emitting
 * `dialogue` events; this function only advances the lifecycle and writes memories.
 */
export async function runAutonomousConversation(
  opts: RunConversationOptions,
  memory: MemoryWriter,
): Promise<ConversationOutcome> {
  const { initiator, invitee, gameTime, location } = opts;

  const byId: Record<string, ConversationParticipant> = {
    [initiator.id]: initiator,
    [invitee.id]: invitee,
  };

  let state = createConversation(initiator.id, invitee.id);
  const transcript: LifecycleTurn[] = [];

  // --- invite → accept/reject ---
  state = stepConversation(state, {
    acceptRoll: opts.acceptRoll ?? 0,
    distance: opts.distanceAfterWalk ?? 0,
    inviteeIsHuman: opts.inviteeIsHuman ?? false,
  });
  if (state.status === "left") {
    // Invite rejected — no conversation, no memories.
    return {
      started: false,
      finalStatus: "left",
      endReason: state.endReason,
      transcript: [],
      memoriesWritten: [],
    };
  }

  // --- walkingOver → participating ---
  state = stepConversation(state, {
    acceptRoll: opts.acceptRoll ?? 0,
    distance: opts.distanceAfterWalk ?? 0,
    inviteeIsHuman: opts.inviteeIsHuman ?? false,
  });
  if (state.status !== "participating") {
    // Never got close enough this run; no turns spoken.
    return {
      started: false,
      finalStatus: state.status,
      endReason: "did_not_reach",
      transcript: [],
      memoriesWritten: [],
    };
  }

  // --- multi-turn participation ---
  // Speakers alternate, starting with the initiator. Bounded by AI Town's cap.
  const order = [initiator, invitee];
  let turnIndex = 0;

  const generate = async (
    phase: "start" | "continue" | "leave",
    speaker: ConversationParticipant,
    other: ConversationParticipant,
    prompt: AssembledPrompt,
    index: number,
  ): Promise<string> => {
    if (opts.generateTurn) {
      try {
        const text = await opts.generateTurn(prompt);
        const trimmed = (text ?? "").trim();
        if (trimmed.length > 0) return trimmed;
      } catch {
        // Fall through to the deterministic placeholder; the brain must never
        // break the tick because an LLM turn failed (WX-BRAIN-REQ-002 offline).
      }
    }
    return offlineTurn(phase, speaker.name, other.name, index);
  };

  while (!shouldLeave(state)) {
    const speaker = order[turnIndex % 2];
    const other = order[(turnIndex + 1) % 2];

    const phase: "start" | "continue" = turnIndex === 0 ? "start" : "continue";
    const promptData = buildPromptData(opts, speaker, other);
    const prompt =
      phase === "start"
        ? buildStartPrompt(promptData)
        : buildContinuePrompt(promptData, toHistory(transcript, byId));

    const content = await generate(phase, speaker, other, prompt, turnIndex + 1);
    transcript.push({ speaker: speaker.id, content });
    state = recordTurn(state);
    turnIndex += 1;

    // AI Town cap is a hard ceiling; the ≥2 minimum is guaranteed because we
    // only allow leaving once at least 2 turns have been spoken.
    if (state.messageCount >= 2 && turnIndex % 2 === 0 && shouldLeaveEarly(state)) {
      break;
    }
  }

  // --- leave: one polite goodbye line, then transition to left ---
  {
    const speaker = order[turnIndex % 2];
    const other = order[(turnIndex + 1) % 2];
    const promptData = buildPromptData(opts, speaker, other);
    const prompt = buildLeavePrompt(promptData, toHistory(transcript, byId));
    const content = await generate("leave", speaker, other, prompt, turnIndex + 1);
    transcript.push({ speaker: speaker.id, content });
    state = recordTurn(state);
  }
  state = requestLeave(state, "natural_end");

  // --- write BOTH parties' memories (AI Town rememberConversation, per participant) ---
  const memoriesWritten = writeBothMemories({
    initiator,
    invitee,
    transcript,
    gameTime,
    location,
    memory,
    byId,
  });

  return {
    started: true,
    finalStatus: "left",
    endReason: state.endReason,
    transcript,
    memoriesWritten,
  };
}

/**
 * A conversation may end before the 8-message cap once at least 2 turns have been
 * spoken. Deterministic here: we end after a full alternating exchange (2 turns)
 * plus one more pair, i.e. cap the natural length at 4 spoken turns unless the LLM
 * drives it longer. Bounded ≥2, ≤8 (WX-BRAIN-AC-002). Pure.
 */
function shouldLeaveEarly(state: ConversationState): boolean {
  return state.messageCount >= 4;
}

/**
 * Write one first-person conversation memory for EACH participant, mirroring AI
 * Town's rememberConversation (which stores a `conversation`-typed memory per
 * agent that references the other player). Deterministic content offline.
 */
function writeBothMemories(params: {
  initiator: ConversationParticipant;
  invitee: ConversationParticipant;
  transcript: LifecycleTurn[];
  gameTime: GameTime;
  location: string;
  memory: MemoryWriter;
  byId: Record<string, ConversationParticipant>;
}): { characterId: string; content: string }[] {
  const { initiator, invitee, transcript, gameTime, location, memory, byId } = params;
  const written: { characterId: string; content: string }[] = [];

  for (const [self, other] of [
    [initiator, invitee],
    [invitee, initiator],
  ] as const) {
    const summary = summarizeFor(self, other, transcript, byId);
    const content = `与${other.name}的对话（${location}）：${summary}`;
    memory.addMemory({
      characterId: self.id,
      type: "conversation",
      content,
      gameTime,
      importance: 5, // AI Town importance default when unscored.
      emotionalValence: 0,
      emotionalIntensity: 3,
      relatedCharacters: [other.id],
      relatedLocation: location,
      tags: ["conversation", "autonomous"],
    });
    written.push({ characterId: self.id, content });
  }

  return written;
}

/** First-person recap of the conversation for `self`. Deterministic. */
function summarizeFor(
  self: ConversationParticipant,
  other: ConversationParticipant,
  transcript: LifecycleTurn[],
  _byId: Record<string, ConversationParticipant>,
): string {
  const mine = transcript.filter((t) => t.speaker === self.id).length;
  const theirs = transcript.length - mine;
  return `我与${other.name}聊了 ${transcript.length} 句（我说 ${mine} 句，${other.name} 说 ${theirs} 句）。`;
}

// Re-export the cap so callers (SA-8) and tests can assert bounds without
// re-importing the FSM module.
export { MAX_CONVERSATION_MESSAGES };
