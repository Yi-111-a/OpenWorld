// test/brain-decision.test.ts
// WX-BRAIN-REQ-001 / WX-BRAIN-AC-001 — free-action decision (agent-brain/decision).
//
// Asserts BEHAVIOUR (not "function called"):
//  - offline determinism: same seed + same input → byte-equal AgentIntent twice.
//  - schema validity: every returned intent passes AgentIntentSchema, kind ∈
//    {move_to, start_conversation, idle}; move_to coords are integers in the interior.
//  - controlled characters are excluded as conversation targets and as decision subjects.
//  - LLM failure / illegal-proposal / no-client → deterministic idle fallback (never throws).
//
// The decision module is pure (no server boot). We import it directly and do NOT
// static-import anything that starts a server. WX_OFFLINE is forced for offline paths.

import { describe, it, expect, beforeAll } from "vitest";
import { decide } from "../server/src/agent-brain/decision/index.js";
import {
  deterministicDecision,
  findConversationCandidate,
  wanderDestination,
  isInBounds,
  PLAYER_CONVERSATION_COOLDOWN,
} from "../server/src/agent-brain/decision/index.js";
import type { DecisionInput } from "../server/src/agent-brain/decision/index.js";
import { AgentIntentSchema } from "../server/src/agent-brain/intent-schema.js";
import { cooldownModifier } from "../server/src/core/relationship.js";

beforeAll(() => {
  // Force offline so `decide` never attempts a network request even if a stray
  // SIMULATION_API_KEY is present in the environment.
  process.env.WX_OFFLINE = "1";
});

function baseInput(overrides: Partial<DecisionInput> = {}): DecisionInput {
  return {
    selfId: "npc-a",
    selfX: 10,
    selfY: 10,
    selfControlled: false,
    bounds: { width: 40, height: 30 },
    peers: [],
    now: 1_700_000_000_000,
    seed: 424242,
    ...overrides,
  };
}

describe("decide (WX-BRAIN-AC-001)", () => {
  it("returns a schema-valid intent with kind ∈ {move_to, start_conversation, idle}", async () => {
    const intent = await decide(baseInput());
    const parsed = AgentIntentSchema.safeParse(intent);
    expect(parsed.success).toBe(true);
    expect(["move_to", "start_conversation", "idle"]).toContain(intent.kind);
  });

  it("offline determinism: same seed + same input → byte-equal intent twice", async () => {
    const input = baseInput({
      peers: [
        { characterId: "npc-b", x: 12, y: 11, controlled: false },
        { characterId: "npc-c", x: 25, y: 25, controlled: false },
      ],
    });
    const first = await decide(input);
    const second = await decide(input);
    // toEqual = byte-equal field comparison; deterministic seeded path.
    expect(second).toEqual(first);
    // And the pure fallback matches the entrypoint (offline path IS the fallback).
    expect(await decide(input)).toEqual(deterministicDecision(input));
  });

  it("different seeds can diverge but each stays schema-valid & in-bounds", async () => {
    const results = new Set<string>();
    for (let seed = 1; seed <= 50; seed++) {
      const intent = await decide(baseInput({ seed }));
      expect(AgentIntentSchema.safeParse(intent).success).toBe(true);
      if (intent.kind === "move_to" && "x" in intent.target) {
        expect(isInBounds(intent.target.x, intent.target.y, { width: 40, height: 30 })).toBe(true);
        expect(Number.isInteger(intent.target.x)).toBe(true);
        expect(Number.isInteger(intent.target.y)).toBe(true);
      }
      results.add(JSON.stringify(intent));
    }
    // Sanity: seeding actually varies the outcome (not a constant).
    expect(results.size).toBeGreaterThan(1);
  });

  it("move_to coordinate always lands in the interior [1..w-2] x [1..h-2]", async () => {
    // No peers → the fallback always wanders (move_to).
    for (let seed = 1; seed <= 100; seed++) {
      const intent = await decide(baseInput({ seed, bounds: { width: 8, height: 6 }, peers: [] }));
      if (intent.kind === "move_to" && "x" in intent.target) {
        expect(intent.target.x).toBeGreaterThanOrEqual(1);
        expect(intent.target.x).toBeLessThanOrEqual(6); // width-2
        expect(intent.target.y).toBeGreaterThanOrEqual(1);
        expect(intent.target.y).toBeLessThanOrEqual(4); // height-2
      }
    }
  });

  it("can produce start_conversation targeting the NEAREST eligible peer", async () => {
    // Search over seeds to find one where the probabilistic invite fires, then assert
    // the target is the nearest eligible peer, never self, never controlled.
    const input = baseInput({
      selfX: 0,
      selfY: 0,
      peers: [
        { characterId: "npc-near", x: 1, y: 1, controlled: false }, // nearest
        { characterId: "npc-far", x: 30, y: 20, controlled: false },
      ],
    });
    let sawConversation = false;
    for (let seed = 1; seed <= 200; seed++) {
      const intent = await decide({ ...input, seed });
      if (intent.kind === "start_conversation") {
        sawConversation = true;
        expect(intent.targetId).toBe("npc-near"); // nearest eligible
        expect(intent.targetId).not.toBe(input.selfId);
      }
    }
    expect(sawConversation).toBe(true);
  });

  it("controlled peers are excluded as conversation targets", async () => {
    const input = baseInput({
      selfX: 0,
      selfY: 0,
      peers: [
        { characterId: "npc-controlled", x: 1, y: 1, controlled: true }, // nearest but controlled
        { characterId: "npc-free", x: 5, y: 5, controlled: false },
      ],
    });
    // The candidate helper must skip the controlled peer entirely.
    const candidate = findConversationCandidate(input);
    expect(candidate?.characterId).toBe("npc-free");

    // And across seeds, a start_conversation intent never targets the controlled peer.
    for (let seed = 1; seed <= 200; seed++) {
      const intent = await decide({ ...input, seed });
      if (intent.kind === "start_conversation") {
        expect(intent.targetId).not.toBe("npc-controlled");
        expect(intent.targetId).toBe("npc-free");
      }
    }
  });

  it("per-pair PLAYER_CONVERSATION_COOLDOWN excludes a recently-conversed peer", async () => {
    const now = 1_700_000_000_000;
    const input = baseInput({
      selfX: 0,
      selfY: 0,
      now,
      peers: [
        // nearest, but conversed 10s ago (< 60s cooldown) → excluded
        { characterId: "npc-recent", x: 1, y: 1, controlled: false, lastConversedAt: now - 10_000 },
        { characterId: "npc-ok", x: 6, y: 6, controlled: false },
      ],
    });
    const candidate = findConversationCandidate(input);
    expect(candidate?.characterId).toBe("npc-ok");
  });

  // WX-REL-AC-007b (spec/031 §3) — friends become eligible for a new conversation
  // SOONER than strangers, under the same elapsed real-time since their last chat.
  it("WX-REL-AC-007b: a 'friend'-labeled peer re-enters the candidate pool sooner than a 'stranger'-labeled peer", () => {
    const now = 1_700_000_000_000;
    // Elapsed since last conversed: strictly between the friend-adjusted cooldown
    // (60000 * 0.5 = 30000ms) and the unadjusted / stranger cooldown (60000ms).
    const elapsed = 45_000;
    const lastConversedAt = now - elapsed;

    const friendInput = baseInput({
      selfX: 0,
      selfY: 0,
      now,
      peers: [
        {
          characterId: "npc-friend",
          x: 1,
          y: 1,
          controlled: false,
          lastConversedAt,
          cooldownMultiplier: cooldownModifier("朋友"),
        },
      ],
    });
    const strangerInput = baseInput({
      selfX: 0,
      selfY: 0,
      now,
      peers: [
        {
          characterId: "npc-stranger",
          x: 1,
          y: 1,
          controlled: false,
          lastConversedAt,
          cooldownMultiplier: cooldownModifier("陌生人"),
        },
      ],
    });

    // At 45s elapsed: friend's effective cooldown (30s) has already lapsed → eligible.
    expect(findConversationCandidate(friendInput)?.characterId).toBe("npc-friend");
    // Stranger's effective cooldown (60s, unchanged) has NOT lapsed → still excluded.
    expect(findConversationCandidate(strangerInput)).toBeUndefined();
  });

  // WX-REL-AC-007c (spec/031 §3) — regression: when the relationship lookup is
  // unavailable / defaults to neutral (no `cooldownMultiplier` supplied at all, the
  // exact shape every caller used before this field existed), cooldown timing must be
  // BYTE-IDENTICAL to the pre-change flat PLAYER_CONVERSATION_COOLDOWN behaviour.
  it("WX-REL-AC-007c: missing cooldownMultiplier behaves exactly as the pre-existing flat cooldown", () => {
    const now = 1_700_000_000_000;

    // Just under the flat cooldown boundary → still excluded (unchanged behaviour).
    const stillCooling = baseInput({
      selfX: 0,
      selfY: 0,
      now,
      peers: [
        {
          characterId: "npc-recent",
          x: 1,
          y: 1,
          controlled: false,
          lastConversedAt: now - (PLAYER_CONVERSATION_COOLDOWN - 1),
        },
      ],
    });
    expect(findConversationCandidate(stillCooling)).toBeUndefined();

    // Just past the flat cooldown boundary → eligible again (unchanged behaviour).
    const justElapsed = baseInput({
      selfX: 0,
      selfY: 0,
      now,
      peers: [
        {
          characterId: "npc-recent",
          x: 1,
          y: 1,
          controlled: false,
          lastConversedAt: now - (PLAYER_CONVERSATION_COOLDOWN + 1),
        },
      ],
    });
    expect(findConversationCandidate(justElapsed)?.characterId).toBe("npc-recent");
  });

  // WX-MOOD-AC-002d (spec/031 §4, 中度阈值) — an agent whose own mood is below the major
  // threshold never INITIATES a conversation (no start_conversation intent), regardless of
  // seed/peer proximity. This is a distinct gate from selfControlled.
  it("WX-MOOD-AC-002d: moodBelowMajorThreshold agent never produces start_conversation", async () => {
    const input = baseInput({
      selfX: 0,
      selfY: 0,
      moodBelowMajorThreshold: true,
      peers: [
        { characterId: "npc-near", x: 1, y: 1, controlled: false }, // would otherwise be nearest eligible
      ],
    });
    for (let seed = 1; seed <= 200; seed++) {
      const intent = deterministicDecision({ ...input, seed });
      expect(intent.kind).not.toBe("start_conversation");
      expect(intent).toEqual({ kind: "idle", reason: "mood too low to initiate" });
    }
    // Same via the async entrypoint (offline path IS the fallback in this suite).
    const viaEntrypoint = await decide(input);
    expect(viaEntrypoint).toEqual({ kind: "idle", reason: "mood too low to initiate" });
  });

  it("WX-MOOD-AC-002d: moodBelowMajorThreshold omitted/false behaves exactly as before (regression)", async () => {
    const input = baseInput({
      selfX: 0,
      selfY: 0,
      peers: [{ characterId: "npc-near", x: 1, y: 1, controlled: false }],
    });
    const withoutField = deterministicDecision(input);
    const withFalse = deterministicDecision({ ...input, moodBelowMajorThreshold: false });
    expect(withFalse).toEqual(withoutField);
  });

  // WX-MOOD-AC-002d — the mood gate only blocks INITIATING; it must not appear anywhere in the
  // accept-an-invitation code path. That path is findConversationCandidate (used to pick WHO a
  // peer might invite) + the acceptModifier/cooldownModifier logic exercised elsewhere in this
  // file (WX-REL-AC-007b/c) — none of those read `moodBelowMajorThreshold` at all, confirmed by
  // inspection of decision/fallback.ts (the field is read exactly once, in the early-return
  // above, before findConversationCandidate is ever called). No separate "accepts invitation"
  // entrypoint exists at this pure-decision level to assert against directly — the actual
  // accept/decline roll for an INCOMING invite lives in the dialogue/session layer (server/src/
  // simulation), not in `deterministicDecision` (which only models the deciding agent's own next
  // move). This test documents that boundary rather than re-asserting unrelated behaviour.
  it("WX-MOOD-AC-002d: mood gate does not alter findConversationCandidate (the accept-path helper)", () => {
    const input = baseInput({
      selfX: 0,
      selfY: 0,
      moodBelowMajorThreshold: true,
      peers: [{ characterId: "npc-near", x: 1, y: 1, controlled: false }],
    });
    // findConversationCandidate has no knowledge of moodBelowMajorThreshold; it still resolves
    // the nearest eligible peer exactly as it would for a mood-unaffected agent.
    expect(findConversationCandidate(input)?.characterId).toBe("npc-near");
  });

  it("controlled deciding agent → idle (never a decision subject, no move/conversation)", async () => {
    const input = baseInput({
      selfControlled: true,
      peers: [{ characterId: "npc-b", x: 11, y: 10, controlled: false }],
    });
    const intent = await decide(input);
    expect(intent.kind).toBe("idle");
    // Deterministic idle both from the entrypoint and the pure fallback.
    expect(deterministicDecision(input).kind).toBe("idle");
  });

  it("idle fallback when the LLM throws (never throws, deterministic idle)", async () => {
    const throwingClient = {
      async call(): Promise<never> {
        throw new Error("simulated LLM outage");
      },
    };
    // Provide a client + a config that looks online, but force the LLM to fail.
    const intent = await decide(baseInput(), {
      llmClient: throwingClient as any,
      llmConfig: { provider: "x", baseURL: "http://x", apiKey: "present", defaultModel: "m" },
    });
    // Note: WX_OFFLINE=1 in this suite forces the offline path regardless — so we also
    // directly exercise the online failure branch by clearing the flag temporarily.
    const prev = process.env.WX_OFFLINE;
    delete process.env.WX_OFFLINE;
    try {
      const online = await decide(baseInput(), {
        llmClient: throwingClient as any,
        llmConfig: { provider: "x", baseURL: "http://x", apiKey: "present", defaultModel: "m" },
      });
      expect(online).toEqual({ kind: "idle", reason: "llm decision failed" });
    } finally {
      if (prev === undefined) process.env.WX_OFFLINE = "1";
      else process.env.WX_OFFLINE = prev;
    }
    expect(AgentIntentSchema.safeParse(intent).success).toBe(true);
  });

  it("illegal LLM proposal (out-of-bounds / non-eligible target) → idle, not the bad move", async () => {
    const prev = process.env.WX_OFFLINE;
    delete process.env.WX_OFFLINE;
    try {
      // Client proposes an out-of-bounds move_to.
      const badMoveClient = {
        async call() {
          return { data: { kind: "move_to", x: 9999, y: -5 } };
        },
      };
      const r1 = await decide(baseInput({ bounds: { width: 40, height: 30 } }), {
        llmClient: badMoveClient as any,
        llmConfig: { provider: "x", baseURL: "http://x", apiKey: "present", defaultModel: "m" },
      });
      expect(r1).toEqual({ kind: "idle", reason: "llm proposal rejected" });

      // Client proposes a conversation with a character that isn't a real peer.
      const badTargetClient = {
        async call() {
          return { data: { kind: "start_conversation", targetId: "ghost" } };
        },
      };
      const r2 = await decide(baseInput({ peers: [{ characterId: "npc-b", x: 11, y: 10, controlled: false }] }), {
        llmClient: badTargetClient as any,
        llmConfig: { provider: "x", baseURL: "http://x", apiKey: "present", defaultModel: "m" },
      });
      expect(r2).toEqual({ kind: "idle", reason: "llm proposal rejected" });
    } finally {
      if (prev === undefined) process.env.WX_OFFLINE = "1";
      else process.env.WX_OFFLINE = prev;
    }
  });

  it("no LLM client supplied → offline deterministic path (byte-repro)", async () => {
    const input = baseInput({ seed: 777, peers: [{ characterId: "npc-z", x: 12, y: 12, controlled: false }] });
    const a = await decide(input); // no deps
    const b = await decide(input); // no deps
    expect(a).toEqual(b);
    expect(a).toEqual(deterministicDecision(input));
  });
});

describe("pure helpers", () => {
  it("wanderDestination stays in-bounds even for tiny maps", () => {
    let seedAcc = 5;
    const rand = () => {
      // simple LCG-ish deterministic stream for the test
      seedAcc = (seedAcc * 1103515245 + 12345) & 0x7fffffff;
      return (seedAcc % 1000) / 1000;
    };
    for (let i = 0; i < 100; i++) {
      const d = wanderDestination({ width: 3, height: 3 }, rand);
      expect(isInBounds(d.x, d.y, { width: 3, height: 3 })).toBe(true);
    }
  });

  it("isInBounds rejects edges and floats", () => {
    expect(isInBounds(0, 5, { width: 40, height: 30 })).toBe(false); // x edge
    expect(isInBounds(39, 5, { width: 40, height: 30 })).toBe(false); // x = width-1
    expect(isInBounds(5, 1.5, { width: 40, height: 30 })).toBe(false); // float
    expect(isInBounds(1, 1, { width: 40, height: 30 })).toBe(true);
    expect(isInBounds(38, 28, { width: 40, height: 30 })).toBe(true); // width-2, height-2
  });
});
