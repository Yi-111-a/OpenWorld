// test/plan-sim.test.ts
// WX-PLAN-REQ-005 / -006 — wake-up throttle wired into stepAiBrain, subscription filtering,
// and the HARD red line: gate OFF ⇒ behaviour byte-identical (baseline unchanged).
//
// Offline full-engine harness (bootstrapOfflineWorld). The wake-up call budget is measured
// via a mock DailyPlanClient + a mock decide client injected into stepAiBrain directly (we
// call stepAiBrain, not simulateTick, to inject deps — simulateTick wires the offline path).

import { describe, it, expect, afterEach } from "vitest";
import { bootstrapOfflineWorld, runOfflineSimulation } from "./helpers/world-harness.js";
import {
  subscriptionFor,
  filterPerceivedEvents,
} from "../server/src/agent-brain/planning/index.js";

afterEach(() => {
  delete process.env.WX_AGENT_BRAIN;
});

describe("WX-PLAN-REQ-006 — subscription + perceived-event filtering (pure)", () => {
  it("AC-006.1/.2 — keeps events at subscribed locations or involving self; prunes the rest", () => {
    const sub = subscriptionFor("npc_1", "market", "bar", []);
    expect(sub.locations.has("market")).toBe(true);
    expect(sub.locations.has("bar")).toBe(true);
    expect(sub.characterIds.has("npc_1")).toBe(true);

    const events = [
      { actorId: "npc_2", targetId: "npc_3", location: "market" }, // kept (location)
      { actorId: "npc_1", targetId: "npc_9", location: "far_away" }, // kept (self actor)
      { actorId: "npc_9", targetId: "npc_1", location: "far_away" }, // kept (self target)
      { actorId: "npc_5", targetId: "npc_6", location: "docks" }, // pruned
    ];
    const kept = filterPerceivedEvents(events, sub);
    expect(kept).toHaveLength(3);
    expect(kept).not.toContainEqual(events[3]);
  });

  it("AC-006.3 — relationship hook: relatedCharacterIds widens the set (behaviour-equivalent when empty)", () => {
    const empty = subscriptionFor("npc_1", "market", null, []);
    const withKin = subscriptionFor("npc_1", "market", null, ["npc_2"]);
    expect(empty.characterIds.has("npc_2")).toBe(false);
    expect(withKin.characterIds.has("npc_2")).toBe(true);
    const ev = [{ actorId: "npc_2", targetId: null, location: "elsewhere" }];
    expect(filterPerceivedEvents(ev, empty)).toHaveLength(0);
    expect(filterPerceivedEvents(ev, withKin)).toHaveLength(1);
  });
});

describe("WX-PLAN-REQ-005 — gate OFF baseline is byte-identical (HARD red line)", () => {
  it("gate off: same seed twice → identical events + character snapshots, zero fetch", async () => {
    delete process.env.WX_AGENT_BRAIN;
    const a = await runOfflineSimulation({ ticks: 6, seed: 12345 });
    const b = await runOfflineSimulation({ ticks: 6, seed: 12345 });
    expect(a.fetchCalls).toBe(0);
    expect(b.fetchCalls).toBe(0);
    expect(b.events).toEqual(a.events);
    expect(b.characters).toEqual(a.characters);
  });

  it("gate off: daily_plan column stays null (planner never invoked)", async () => {
    delete process.env.WX_AGENT_BRAIN;
    const world = await bootstrapOfflineWorld();
    try {
      for (let i = 0; i < 4; i++) await world.engine.simulateTick();
      const rows = world.modules.db
        .getDb()
        .prepare(`SELECT daily_plan FROM character_states`)
        .all() as { daily_plan: string | null }[];
      expect(rows.every((r) => r.daily_plan === null)).toBe(true);
    } finally {
      world.teardown();
    }
  });
});

describe("WX-PLAN-REQ-002/005 — gate ON: plans persisted, wake-up throttles deliberation", () => {
  it("gate on offline: NPCs get a persisted daily_plan; deterministic across two runs", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      const { __resetPlanningCacheForTests } = await import(
        "../server/src/agent-brain/planning-step.js"
      );
      __resetPlanningCacheForTests();

      for (let i = 0; i < 4; i++) await world.engine.simulateTick();
      const rows = world.modules.db
        .getDb()
        .prepare(`SELECT character_id, daily_plan FROM character_states`)
        .all() as { character_id: string; daily_plan: string | null }[];
      // At least one NPC has a persisted plan (offline template).
      const planned = rows.filter((r) => r.daily_plan !== null);
      expect(planned.length).toBeGreaterThan(0);
      // Each persisted plan parses to 5 items.
      for (const r of planned) {
        const plan = JSON.parse(r.daily_plan!);
        expect(plan.items).toHaveLength(5);
      }
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });

  it("AC-002.3/-005.2 — online daily_plan called at most once per NPC per game day (mock count)", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      const planningStep = await import("../server/src/agent-brain/planning-step.js");
      planningStep.__resetPlanningCacheForTests();
      const { stepAiBrain } = await import("../server/src/agent-brain/step.js");

      const ids = world.characterManager.getAllProfiles().map((p: { id: string }) => p.id);

      // Mock personalisation client: counts each daily_plan call, returns a valid unchanged plan.
      let planCalls = 0;
      const dailyPlanClient = {
        personalize: async (params: { template: { items: unknown[] } }) => {
          planCalls++;
          return params.template.items; // valid (unchanged) → passes validation
        },
      };

      // Drive stepAiBrain many times WITHIN one game day (game time does not advance the day
      // because we never call runCycleTransition). ensureDailyPlan must be idempotent per day →
      // exactly one personalisation call per NPC across all ticks of the day.
      const ticksWithinDay = 20;
      for (let t = 0; t < ticksWithinDay; t++) {
        await stepAiBrain(ids, {
          characterManager: world.characterManager,
          worldManager: world.worldManager,
          dialogueGenerator: world.dialogueGenerator,
          dailyPlanClient,
        });
      }

      // At most one per NPC per day → ≤ number of NPCs, and far under the 250/day budget.
      expect(planCalls).toBeLessThanOrEqual(ids.length);
      expect(planCalls).toBe(ids.length); // idempotent: exactly one per NPC this day
      expect(planCalls).toBeLessThanOrEqual(250);
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });

  it("WX-PLAN-AC-016.4 — a NPC with personalGoal eventually gets plan_activity_label '为心事奔忙'", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      const planningStep = await import("../server/src/agent-brain/planning-step.js");
      const { activityLabelFor } = await import(
        "../server/src/agent-brain/planning/activity-labels.js"
      );
      const economyStore = await import("../server/src/store/economy-store.js");

      const id = world.characterManager.getAllProfiles()[0].id as string;
      // Give this NPC a personal goal (test-only mutation of the live in-memory profile;
      // mirrors how a real worldgen-produced profile would carry this field).
      const profile = world.characterManager.getProfile(id) as unknown as {
        personalGoal?: { text: string; type: "fetch" | "deliver" | "talk" } | null;
      };
      profile.personalGoal = { text: "寻回一件旧物", type: "fetch" };
      // Keep gold well above LOW_GOLD_THRESHOLD so the (pre-existing, unrelated) survival
      // gold-pressure rewrite in planner.applySurvival doesn't overwrite our goal-errand
      // segment back to "work" — that rewrite operates independently on resolved segments
      // and is orthogonal to WX-PLAN-REQ-016; this isolates the behaviour under test.
      economyStore.setGold(id, 999);

      const wm = world.worldManager;
      let sawGoalLabel = false;
      // Scan several game days; for each, ensure a plan then (if it contains a "goal" segment)
      // bounded-scan ticks within that day until currentSegment resolves to it (mirrors
      // activity-label.test.ts's AC-002a bounded tick-search pattern) and drive plan-follow.
      for (let day = 0; day < 30 && !sawGoalLabel; day++) {
        planningStep.__resetPlanningCacheForTests();
        const time0 = { day, tick: 0 };
        const planResult = await planningStep.ensureDailyPlan(id, world.characterManager, wm, time0);
        expect(planResult).not.toBeNull();
        if (!planResult!.segments.some((s) => s.activityTag === "goal")) continue;

        for (let tick = 0; tick < 200 && !sawGoalLabel; tick++) {
          const segTime = { day, tick };
          const seg = planningStep.currentSegment(planResult!.segments, segTime, wm);
          if (seg && seg.activityTag === "goal") {
            planningStep.planFollowMove(id, segTime, wm, 1);
            const label = world.characterManager.getState(id).planActivityLabel;
            expect(label).toBe(activityLabelFor("goal"));
            expect(label).toBe("为心事奔忙");
            sawGoalLabel = true;
          }
        }
      }
      expect(sawGoalLabel).toBe(true);
    } finally {
      world.teardown();
    }
  });

  it("AC-005.3 — shouldDeliberate throttles: not every tick triggers deliberation", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      const planningStep = await import("../server/src/agent-brain/planning-step.js");
      planningStep.__resetPlanningCacheForTests();

      const id = world.characterManager.getAllProfiles()[0].id as string;
      const wm = world.worldManager;
      const time0 = wm.getCurrentTime();

      // Before a plan exists → deliberate is allowed (ensureDailyPlan will run).
      expect(planningStep.shouldDeliberate(id, time0, wm)).toBe(true);

      // Establish a plan (schedules the next wake at the next period boundary).
      await planningStep.ensureDailyPlan(id, world.characterManager, wm, time0);

      // Immediately after (still same tick, not interrupted) → should NOT deliberate again.
      expect(planningStep.shouldDeliberate(id, time0, wm, false)).toBe(false);
      // An interruption forces deliberation regardless of the wake schedule.
      expect(planningStep.shouldDeliberate(id, time0, wm, true)).toBe(true);
    } finally {
      world.teardown();
    }
  });
});

// WX-MOOD-REQ-002（spec/031 §4，中度阈值）—— real mood wiring: agent-brain/planning-step.ts's
// ensureDailyPlan() must compute a REAL MoodSnapshot (via core/mood.ts#moodForCharacter +
// effectiveThresholds) and thread it into generateDailyPlan()'s `mood` param, so a genuinely
// low-mood NPC's evening plan segment is actually rewritten by planner.ts's applyMoodOverride —
// not just plumbed through with the caller always passing null/undefined.
describe("WX-MOOD-REQ-002 — real mood wired into ensureDailyPlan (planning-step.ts)", () => {
  it("低 mood 记忆 → ensureDailyPlan 产出的晚间 segment 被 applyMoodOverride 改写（真实数据驱动）", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      const planningStep = await import("../server/src/agent-brain/planning-step.js");
      planningStep.__resetPlanningCacheForTests();

      const id = world.characterManager.getAllProfiles()[0].id as string;
      const wm = world.worldManager;
      const time0 = wm.getCurrentTime();

      // Seed a strongly negative, high-intensity, recent memory so moodForCharacter computes
      // a value well below effectiveThresholds(0).major (20) — MOOD_BASELINE(50) + (-1*10*~1) ≈ 40
      // is not enough; use several strongly negative memories to push well under 20.
      for (let i = 0; i < 6; i++) {
        world.characterManager.memoryManager.addMemory({
          characterId: id,
          type: "experience",
          content: `伤心事 ${i}`,
          gameTime: time0,
          importance: 5,
          emotionalValence: -1,
          emotionalIntensity: 10,
        });
      }
      world.characterManager.memoryManager.clearCache();

      const planResult = await planningStep.ensureDailyPlan(id, world.characterManager, wm, time0);
      expect(planResult).not.toBeNull();

      const evening = planResult!.segments.find((s) => s.period === "evening");
      expect(evening).toBeDefined();
      // applyMoodOverride's exact rewrite (planner.ts): self-isolating evening plan text.
      expect(evening!.plan).toBe("不想搭理人，自己一个人待着");
      expect(evening!.motivation).toBe("心情低落，不想见人");
      expect(evening!.placeKind).toBe("home");
    } finally {
      world.teardown();
    }
  });

  it("回归：无低 mood 记忆的 NPC 晚间 segment 完全不受影响（沿用既有模板行为）", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      const planningStep = await import("../server/src/agent-brain/planning-step.js");
      planningStep.__resetPlanningCacheForTests();

      const id = world.characterManager.getAllProfiles()[0].id as string;
      const wm = world.worldManager;
      const time0 = wm.getCurrentTime();

      // No memories seeded → moodForCharacter returns MOOD_BASELINE (50), well above major (20).
      const planResult = await planningStep.ensureDailyPlan(id, world.characterManager, wm, time0);
      expect(planResult).not.toBeNull();

      const evening = planResult!.segments.find((s) => s.period === "evening");
      expect(evening).toBeDefined();
      expect(evening!.plan).not.toBe("不想搭理人，自己一个人待着");
    } finally {
      world.teardown();
    }
  });

  // WX-MOOD-REQ-002 — trait-sum wiring proof for `moodOf()` inside planning-step.ts:
  // `thresholdModifierSumFor(profile.traits)` must actually flow into the `effectiveThresholds`
  // call that produces the `MoodSnapshot` threaded into `generateDailyPlan`'s `mood` param —
  // not just exist unused. `trait_irritable` has `moodThresholdModifier: -6`, which LOWERS
  // `minor`/`major` (major: 20 → 29*4/7≈16.57), so a mood value of exactly 20 no longer counts
  // as "below major" for an irritable character even though it clearly does for a no-traits
  // character — the evening override must therefore NOT fire for the irritable NPC while it
  // DOES fire (per the earlier "低 mood 记忆" test) for a plain NPC at a much lower mood, and
  // must also NOT fire for the irritable NPC at this same boundary value where a plain NPC
  // WOULD be affected.
  it("WX-MOOD-AC-002d: trait_irritable(-6) 的 NPC 在同一边界 mood 值下不像无 trait 的 NPC 那样跌破 major 阈值（真实 traits 求和接线）", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      const planningStep = await import("../server/src/agent-brain/planning-step.js");
      planningStep.__resetPlanningCacheForTests();
      const { effectiveThresholds } = await import("../server/src/core/mood.js");
      const { thresholdModifierSumFor } = await import("../server/src/core/trait-library.js");

      const profiles = world.characterManager.getAllProfiles();
      expect(profiles.length).toBeGreaterThanOrEqual(2);
      const [irritableRef, plainRef] = profiles;
      const irritableId = irritableRef.id as string;
      const plainId = plainRef.id as string;
      const wm = world.worldManager;
      const time0 = wm.getCurrentTime();

      const irritableProfile = world.characterManager.getProfile(irritableId);
      irritableProfile.traits = ["trait_irritable"];
      const plainProfile = world.characterManager.getProfile(plainId);
      expect(plainProfile.traits ?? []).toEqual([]);

      // Sanity: thresholds genuinely diverge (proves the sum isn't silently ignored).
      const irritableThresholds = effectiveThresholds(
        thresholdModifierSumFor(irritableProfile.traits),
      );
      const plainThresholds = effectiveThresholds(thresholdModifierSumFor(plainProfile.traits));
      expect(irritableThresholds.major).toBeLessThan(plainThresholds.major);

      // Identical memories → identical mood(20) for both, which sits below plain's major(20 is
      // NOT < 20 actually — use a slightly lower mood so plain crosses but irritable doesn't:
      // mood 18 < plain.major(20) → true; mood 18 < irritable.major(16.57) → false.
      for (const id of [irritableId, plainId]) {
        world.characterManager.memoryManager.addMemory({
          characterId: id,
          type: "experience",
          content: "有点闹心",
          gameTime: time0,
          importance: 5,
          emotionalValence: -1,
          emotionalIntensity: 32, // MOOD_BASELINE(50) - 32*~1 = 18
        });
      }
      world.characterManager.memoryManager.clearCache();

      const { moodForCharacter } = await import("../server/src/core/mood.js");
      expect(moodForCharacter(irritableId, time0)).toBe(18);
      expect(moodForCharacter(plainId, time0)).toBe(18);

      const irritablePlan = await planningStep.ensureDailyPlan(
        irritableId,
        world.characterManager,
        wm,
        time0,
      );
      const plainPlan = await planningStep.ensureDailyPlan(plainId, world.characterManager, wm, time0);
      expect(irritablePlan).not.toBeNull();
      expect(plainPlan).not.toBeNull();

      const irritableEvening = irritablePlan!.segments.find((s) => s.period === "evening");
      const plainEvening = plainPlan!.segments.find((s) => s.period === "evening");
      expect(irritableEvening).toBeDefined();
      expect(plainEvening).toBeDefined();

      // The irritable NPC's raised bar (lowered major threshold) means mood 18 is NOT below
      // it → evening plan stays the ordinary template.
      expect(irritableEvening!.plan).not.toBe("不想搭理人，自己一个人待着");
      // The plain NPC's major(20) IS crossed by mood 18 → override fires.
      expect(plainEvening!.plan).toBe("不想搭理人，自己一个人待着");
    } finally {
      world.teardown();
    }
  });
});

// WX-MOOD-REQ-002（spec/031 §4，中度阈值）—— real mood wiring: agent-brain/step.ts's per-tick
// DecisionInput assembly must compute a REAL `moodBelowMajorThreshold` (via
// core/mood.ts#moodForCharacter + effectiveThresholds) for the deciding agent itself, so a
// genuinely low-mood NPC actually refuses to INITIATE a conversation this tick (deterministic
// fallback's early-return in decision/fallback.ts) — not just plumbed through as always-undefined.
describe("WX-MOOD-REQ-002 — real mood wired into stepAiBrain's DecisionInput (step.ts)", () => {
  it("低 mood 的 NPC 即使有可对话的近邻，也不会主动发起对话（真实数据驱动 moodBelowMajorThreshold）", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      const planningStep = await import("../server/src/agent-brain/planning-step.js");
      planningStep.__resetPlanningCacheForTests();
      const { stepAiBrain } = await import("../server/src/agent-brain/step.js");
      const charStateStore = await import("../server/src/store/character-state-store.js");
      const { moodForCharacter, effectiveThresholds } = await import("../server/src/core/mood.js");

      const profiles = world.characterManager.getAllProfiles();
      expect(profiles.length).toBeGreaterThanOrEqual(2);
      const [self, other] = profiles;
      const time0 = world.worldManager.getCurrentTime();

      // Put both characters on the same map, right next to each other, so a conversation would
      // otherwise be geometrically eligible (nearest-peer selection in findConversationCandidate).
      const mapId = charStateStore.getCharacterMapId(self.id) ?? charStateStore.getCharacterMapId(other.id) ?? null;
      if (mapId) {
        charStateStore.updateCharacterState(self.id, { mapId });
        charStateStore.updateCharacterState(other.id, { mapId });
      }
      charStateStore.updateCharacterState(self.id, { x: 10, y: 10 });
      charStateStore.updateCharacterState(other.id, { x: 11, y: 10 });

      // Seed a strongly negative mood for `self` only.
      for (let i = 0; i < 6; i++) {
        world.characterManager.memoryManager.addMemory({
          characterId: self.id,
          type: "experience",
          content: `伤心事 ${i}`,
          gameTime: time0,
          importance: 5,
          emotionalValence: -1,
          emotionalIntensity: 10,
        });
      }
      world.characterManager.memoryManager.clearCache();

      // Drive stepAiBrain directly (deterministic offline decide path). NOTE: because this test
      // never advances gameTime, every tick is geometrically eligible for a FRESH conversation
      // (no wall-clock-driven cooldown ever elapses in this harness), and each completed
      // conversation writes a POSITIVE-valence memory for both participants (bridge's
      // leave_conversation double-sided write, intent-bridge.ts) — so `self`'s mood gradually
      // RECOVERS above the major threshold after enough ticks of being invited-to and
      // conversing. That recovery is genuine, correct behaviour (not a bug in this wiring), so
      // this test only asserts the invariant while `self`'s own mood is STILL below major: as
      // soon as moodForCharacter(self) recovers to >= major, the assertion window ends (the
      // mood-block guarantee only ever applied "while below threshold" in the first place,
      // WX-MOOD-AC-002f).
      let selfInitiatedConversationWhileLowMood = false;
      let observedAtLeastOneLowMoodTick = false;
      for (let t = 0; t < 20; t++) {
        const moodBefore = moodForCharacter(self.id, world.worldManager.getCurrentTime());
        const belowMajor = moodBefore < effectiveThresholds(0).major;
        if (!belowMajor) break; // mood recovered — the guarantee's precondition no longer holds
        observedAtLeastOneLowMoodTick = true;

        const result = await stepAiBrain([self.id, other.id], {
          characterManager: world.characterManager,
          worldManager: world.worldManager,
          dialogueGenerator: world.dialogueGenerator,
        });
        if (result.conversed.includes(self.id)) selfInitiatedConversationWhileLowMood = true;
      }

      // Sanity: the seeded memories did produce at least one genuinely-low-mood tick to test.
      expect(observedAtLeastOneLowMoodTick).toBe(true);
      expect(selfInitiatedConversationWhileLowMood).toBe(false);
    } finally {
      world.teardown();
    }
  });

  it("回归：无低 mood 记忆时门控关闭 → stepAiBrain 早返回，完全不受 mood 计算影响", async () => {
    delete process.env.WX_AGENT_BRAIN;
    const world = await bootstrapOfflineWorld();
    try {
      const { stepAiBrain } = await import("../server/src/agent-brain/step.js");
      const profiles = world.characterManager.getAllProfiles();
      const result = await stepAiBrain(profiles.map((p: { id: string }) => p.id), {
        characterManager: world.characterManager,
        worldManager: world.worldManager,
        dialogueGenerator: world.dialogueGenerator,
      });
      expect(result.enabled).toBe(false);
      expect(result.moved).toEqual([]);
      expect(result.conversed).toEqual([]);
      expect(result.actions).toBe(0);
    } finally {
      world.teardown();
    }
  });

  // WX-MOOD-REQ-002 — trait-sum wiring proof: `thresholdModifierSumFor(profile.traits)` must
  // actually flow into step.ts's `effectiveThresholds(...)` call, not just exist unused
  // elsewhere. `trait_resilient` has `moodThresholdModifier: +6` (trait-library.ts), which
  // RAISES `major` from 20 (no traits) to 41*4/7≈23.43 — so a mood value of exactly 20 sits
  // BELOW major for a resilient character but NOT below major (20 < 20 is false) for a
  // no-traits character. We drive `moodForCharacter` directly (same real memory store the
  // production code reads) to confirm both characters land at mood===20 first, then assert
  // `effectiveThresholds(thresholdModifierSumFor(...))` — the exact expression step.ts now
  // uses — diverges between them.
  it("WX-MOOD-AC-002d: trait_resilient(+6) 的 NPC 在同一 mood 值下比无 trait 的 NPC 更容易跌破 major 阈值（真实 traits 求和接线）", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      const { moodForCharacter, effectiveThresholds } = await import("../server/src/core/mood.js");
      const { thresholdModifierSumFor } = await import("../server/src/core/trait-library.js");

      const profiles = world.characterManager.getAllProfiles();
      expect(profiles.length).toBeGreaterThanOrEqual(2);
      const [resilientProfileRef, plainProfileRef] = profiles;
      const resilientId = resilientProfileRef.id as string;
      const plainId = plainProfileRef.id as string;
      const time0 = world.worldManager.getCurrentTime();

      // Give one character the resilient trait; leave the other with no traits (fixture default).
      const resilientProfile = world.characterManager.getProfile(resilientId);
      resilientProfile.traits = ["trait_resilient"];
      const plainProfile = world.characterManager.getProfile(plainId);
      expect(plainProfile.traits ?? []).toEqual([]);

      // Seed IDENTICAL memories for both so both land at the exact same mood value (20).
      for (const id of [resilientId, plainId]) {
        world.characterManager.memoryManager.addMemory({
          characterId: id,
          type: "experience",
          content: "小小的不顺心",
          gameTime: time0,
          importance: 5,
          emotionalValence: -1,
          emotionalIntensity: 30, // MOOD_BASELINE(50) - 30*~1(weight) = 20
        });
      }
      world.characterManager.memoryManager.clearCache();

      const resilientMood = moodForCharacter(resilientId, time0);
      const plainMood = moodForCharacter(plainId, time0);
      expect(resilientMood).toBe(20);
      expect(plainMood).toBe(20);

      // Sanity: the two thresholds genuinely differ (proves the trait sum isn't being ignored).
      const resilientThresholds = effectiveThresholds(
        thresholdModifierSumFor(resilientProfile.traits),
      );
      const plainThresholds = effectiveThresholds(thresholdModifierSumFor(plainProfile.traits));
      expect(resilientThresholds.major).toBeGreaterThan(plainThresholds.major);
      expect(resilientMood).toBeLessThan(resilientThresholds.major); // 20 < 23.43 → below
      expect(plainMood).toBeGreaterThanOrEqual(plainThresholds.major); // 20 < 20 is false → not below

      // Full-loop proof: only the resilient (mood-below-major) character is blocked from
      // INITIATING a conversation; the plain character (not below major) can still initiate.
      const charStateStore = await import("../server/src/store/character-state-store.js");
      const mapId =
        charStateStore.getCharacterMapId(resilientId) ??
        charStateStore.getCharacterMapId(plainId) ??
        null;
      if (mapId) {
        charStateStore.updateCharacterState(resilientId, { mapId });
        charStateStore.updateCharacterState(plainId, { mapId });
      }
      charStateStore.updateCharacterState(resilientId, { x: 10, y: 10 });
      charStateStore.updateCharacterState(plainId, { x: 11, y: 10 });

      const { stepAiBrain } = await import("../server/src/agent-brain/step.js");
      let resilientInitiated = false;
      for (let t = 0; t < 20; t++) {
        const before = moodForCharacter(resilientId, world.worldManager.getCurrentTime());
        const stillBelow =
          before <
          effectiveThresholds(thresholdModifierSumFor(resilientProfile.traits)).major;
        if (!stillBelow) break; // recovered via positive-valence conversation memories — expected
        const result = await stepAiBrain([resilientId, plainId], {
          characterManager: world.characterManager,
          worldManager: world.worldManager,
          dialogueGenerator: world.dialogueGenerator,
        });
        if (result.conversed.includes(resilientId)) resilientInitiated = true;
      }
      expect(resilientInitiated).toBe(false);
    } finally {
      world.teardown();
    }
  });
});
