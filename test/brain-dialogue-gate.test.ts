// test/brain-dialogue-gate.test.ts
// WX-PLAN-REQ-014 (spec/019) — 6-NPC-world dialogue-gate tuning:
//  - constant values (INVITE_ACCEPT_PROBABILITY, MAX_CONVERSATION_MESSAGES,
//    PAIR_DIALOGUE_COOLDOWN_GAME_TICKS, MAX_CONCURRENT_BRAIN_CONVERSATIONS),
//  - town-wide concurrency cap enforced in stepAiBrain (step.ts),
//  - acceptModifier hook: absent → byte-identical to pre-hook behaviour; present → provably
//    changes the accept/reject outcome for a known seed.
//
// Pure-function + injected-deps level; concurrency-cap test drives stepAiBrain directly against
// the offline harness (mirrors test/plan-sim.test.ts's convention), not simulateTick.

import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  INVITE_ACCEPT_PROBABILITY,
  MAX_CONVERSATION_MESSAGES,
  PAIR_DIALOGUE_COOLDOWN_GAME_TICKS,
  MAX_CONCURRENT_BRAIN_CONVERSATIONS,
  deterministicDecision,
} from "../server/src/agent-brain/decision/index.js";
import type { DecisionInput } from "../server/src/agent-brain/decision/index.js";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";

afterEach(() => {
  delete process.env.WX_AGENT_BRAIN;
});

/**
 * WX-PLAN-AC-014.2 — a single-map world with SIX co-located NPCs (no mainAreaPoints → every
 * NPC's default position is (0,0), same map, same "main_area" location — satisfying
 * intent-bridge's start_conversation co-location requirement without any movement needed).
 * More NPCs than MAX_CONCURRENT_BRAIN_CONVERSATIONS*2 so the cap has room to bind.
 */
function createSixNpcCoLocatedWorldDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-dialogue-gate-world-"));
  const cfgDir = path.join(dir, "config");
  const charDir = path.join(cfgDir, "characters");
  fs.mkdirSync(charDir, { recursive: true });

  const world = {
    worldName: "对话门测试镇",
    worldDescription: "六人同点世界，用于并发对话上限断言（spec/019）。",
    contentLanguage: "zh",
    scene: { sceneType: "open", startTime: "08:00", tickDurationMinutes: 15 },
    worldActions: [],
    locations: [
      {
        id: "main_area",
        name: "广场",
        description: "六人共处一处的测试广场。",
        adjacentLocations: [],
        objects: [],
      },
    ],
    mainAreaPoints: [],
    worldSize: { width: 200, height: 200, tileSize: 8, gridWidth: 25, gridHeight: 25 },
  };
  fs.writeFileSync(path.join(cfgDir, "world.json"), JSON.stringify(world, null, 2));

  const scene = {
    sceneType: "open",
    startTime: "08:00",
    tickDurationMinutes: 15,
    maxTicks: 96,
    displayFormat: "modern",
    description: "六人同点测试世界的一天。",
    multiDay: { enabled: false, endOfDayText: "", newDayText: "", nextDayStartTime: "08:00" },
  };
  fs.writeFileSync(path.join(cfgDir, "scene.json"), JSON.stringify(scene, null, 2));

  for (let i = 1; i <= 6; i++) {
    const id = `npc_${i}`;
    const profile = {
      id,
      name: id,
      role: "路人",
      nickname: id,
      startPosition: "main_area",
      backstory: "测试角色。",
      coreMotivation: "过好每一天",
      coreValues: ["平和"],
      speakingStyle: "简短",
      fears: [],
      preferredLocations: [],
      preferredActivities: [],
      socialStyle: "extrovert",
      extraversionLevel: 1,
      intuitionLevel: 0,
      skills: [],
      writeDiary: false,
      fourthWallCandidate: false,
      tags: [],
      initialMemories: [],
    };
    fs.writeFileSync(path.join(charDir, `${id}.json`), JSON.stringify(profile, null, 2));
  }

  return dir;
}

function baseInput(overrides: Partial<DecisionInput> = {}): DecisionInput {
  return {
    selfId: "npc-a",
    selfX: 10,
    selfY: 10,
    selfControlled: false,
    bounds: { width: 40, height: 30 },
    peers: [{ characterId: "npc-b", x: 11, y: 10, controlled: false }],
    now: 1_700_000_000_000,
    seed: 4, // first mulberry32(4) draw ≈ 0.9236 — ABOVE 0.8, so an unmodified roll rejects.
    ...overrides,
  };
}

describe("WX-PLAN-AC-014.1 — 6-NPC-world constant values", () => {
  it("dialogue-gate constants match the spec/019 target values", () => {
    expect(INVITE_ACCEPT_PROBABILITY).toBe(0.8);
    expect(MAX_CONVERSATION_MESSAGES).toBe(8);
    expect(PAIR_DIALOGUE_COOLDOWN_GAME_TICKS).toBe(8); // 2 game hours / 15 game-min per tick
    expect(MAX_CONCURRENT_BRAIN_CONVERSATIONS).toBe(2);
  });
});

describe("WX-PLAN-AC-014.3 — acceptModifier hook defaults to zero influence", () => {
  it("omitting acceptModifier reproduces the exact pre-hook AgentIntent for a known seed", () => {
    // seed=4's raw roll (~0.9236) is >= INVITE_ACCEPT_PROBABILITY(0.8) → declines the invite
    // and falls through to wander, with NO acceptModifier supplied at all.
    const input = baseInput();
    const result = deterministicDecision(input);
    expect(result.kind).toBe("move_to"); // invite declined → wander (not start_conversation)
  });

  it("byte-identical across repeated calls with the same input (no hidden state)", () => {
    const input = baseInput();
    const a = deterministicDecision(input);
    const b = deterministicDecision(input);
    expect(b).toEqual(a);
  });
});

describe("WX-PLAN-AC-014.4 — acceptModifier hook, when injected, provably changes the outcome", () => {
  it("a seed that rejects with modifier=0 ACCEPTS once acceptModifier pushes the roll under threshold", () => {
    const withoutModifier = deterministicDecision(baseInput());
    expect(withoutModifier.kind).toBe("move_to"); // baseline: declined

    const withModifier = deterministicDecision(
      baseInput({ acceptModifier: () => 1 }), // +1 guarantees rand() < 0.8+1 always
    );
    expect(withModifier.kind).toBe("start_conversation");
    expect((withModifier as { targetId: string }).targetId).toBe("npc-b");
  });

  it("acceptModifier receives (selfId, candidateId) — a negative modifier can also suppress an otherwise-accepted invite", () => {
    // Find a seed whose raw roll is comfortably below 0.8 first (so baseline accepts).
    let acceptingSeed: number | null = null;
    for (let seed = 1; seed <= 200; seed++) {
      const r = deterministicDecision(baseInput({ seed }));
      if (r.kind === "start_conversation") {
        acceptingSeed = seed;
        break;
      }
    }
    expect(acceptingSeed).not.toBeNull();

    const seenArgs: [string, string][] = [];
    const suppressed = deterministicDecision(
      baseInput({
        seed: acceptingSeed!,
        acceptModifier: (a, b) => {
          seenArgs.push([a, b]);
          return -1; // guarantees rand() >= 0.8-1 fails (since rand() >= 0 always)
        },
      }),
    );
    expect(suppressed.kind).toBe("move_to");
    expect(seenArgs).toEqual([["npc-a", "npc-b"]]);
  });
});

describe("WX-PLAN-AC-014.2 — town-wide concurrent-conversation cap enforced in stepAiBrain", () => {
  it(`stepAiBrain never opens more than ${MAX_CONCURRENT_BRAIN_CONVERSATIONS} conversations in a single tick, across 6 co-located NPCs`, async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const worldDir = createSixNpcCoLocatedWorldDir();
    const world = await bootstrapOfflineWorld({ worldDir });
    try {
      const { stepAiBrain } = await import("../server/src/agent-brain/step.js");
      const ids = world.characterManager.getAllProfiles().map((p: { id: string }) => p.id);
      expect(ids).toHaveLength(6); // all six default to the SAME (0,0) position + "main_area"

      // A generous action budget (well above 6) so the budget itself never becomes the
      // binding constraint — only MAX_CONCURRENT_BRAIN_CONVERSATIONS should bind here.
      let anyConversationObservedAcrossTicks = false;
      for (let t = 0; t < 60; t++) {
        const result = await stepAiBrain(ids, {
          characterManager: world.characterManager,
          worldManager: world.worldManager,
          dialogueGenerator: world.dialogueGenerator,
          maxBrainActionsPerTick: 64,
          seedBase: t, // vary seed so different ticks roll different invite decisions
        });
        if (result.conversed.length > 0) anyConversationObservedAcrossTicks = true;
        // `conversed` = agents that successfully OPENED a session this tick (one entry per
        // opened session, since each session has exactly one initiator) — this is precisely
        // what MAX_CONCURRENT_BRAIN_CONVERSATIONS bounds.
        expect(
          result.conversed.length,
          `tick ${t} opened ${result.conversed.length} conversations: ${JSON.stringify(result.conversed)}`,
        ).toBeLessThanOrEqual(MAX_CONCURRENT_BRAIN_CONVERSATIONS);
      }
      // Sanity: with 6 extroverted co-located NPCs and INVITE_ACCEPT_PROBABILITY=0.8 rolled
      // across 60 varied seeds, at least one tick actually opened a conversation — otherwise
      // this test would vacuously pass by never exercising the capped code path at all.
      expect(anyConversationObservedAcrossTicks).toBe(true);
    } finally {
      world.teardown();
      fs.rmSync(worldDir, { recursive: true, force: true });
    }
  });
});
