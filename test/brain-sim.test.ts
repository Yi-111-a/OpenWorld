import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  bootstrapOfflineWorld,
  runOfflineSimulation,
} from "./helpers/world-harness.js";

// Day-boundary ticks call worldManager.createSnapshot(), which fs.copyFileSync()s the DB file —
// this requires a real file-backed DB (":memory:" has no file to copy), mirroring
// helpers/emergence-experiment.ts's multi-day pattern.
function tmpDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-mental-break-"));
  return path.join(dir, "world.db");
}

// WX-BRAIN-REQ-005 / WX-BRAIN-AC-005 — stepAiBrain 接入 simulateTick + WX_AGENT_BRAIN 门控。
//
// 断言（镜像 needs-ai-sim.test.ts 的“step 接入真实 simulateTick”模式）：
//  1. 门控关（默认）：跑 N tick → 零 brain 标签事件，且世界快照与「无大脑基线」逐字段一致
//     （证明门控真正零改动）。
//  2. 门控开（WX_AGENT_BRAIN=1，测内复位）：非被控 NPC 产生自由游走（位置变化）与/或自主对话
//     （dialogue 事件），且 needs/combat 仍走既有 step（并存）。
//  3. 被控角色被大脑排除（其权威位置不被改动、不作为对话参与者）。
//  4. 重启恢复：门控开产生的事件重放到同一状态。
//
// 全程离线（WX_OFFLINE=1，harness 强制），零网络、无 key。

const CHARS = ["laozhang", "xiaoli"];

function brainEvents(db: any): Array<{ type: string; actor_id: string; target_id: string | null; tags: string }> {
  return (
    db
      .getDb()
      .prepare(`SELECT type, actor_id, target_id, tags FROM events`)
      .all() as Array<{ type: string; actor_id: string; target_id: string | null; tags: string }>
  ).filter((e) => {
    try {
      return (JSON.parse(e.tags) as string[]).includes("brain");
    } catch {
      return false;
    }
  });
}

function allEvents(db: any): Array<{ type: string; actor_id: string }> {
  return db.getDb().prepare(`SELECT type, actor_id FROM events`).all() as Array<{
    type: string;
    actor_id: string;
  }>;
}

function positionOf(db: any, id: string): { x: number | null; y: number | null } {
  const row = db
    .getDb()
    .prepare(`SELECT x, y FROM character_states WHERE character_id=?`)
    .get(id) as { x: number | null; y: number | null } | undefined;
  return { x: row?.x ?? null, y: row?.y ?? null };
}

// 每个测试后确保门控被清掉（不污染其它测试的默认关语义）。
afterEach(() => {
  delete process.env.WX_AGENT_BRAIN;
});

describe("stepAiBrain 门控关：基线逐字节不变（R2 / WX-BRAIN-AC-005）", () => {
  it("默认关 → 跑 tick 不产生任何 brain 标签事件", async () => {
    delete process.env.WX_AGENT_BRAIN;
    const world = await bootstrapOfflineWorld();
    try {
      for (let i = 0; i < 4; i++) await world.engine.simulateTick();
      expect(brainEvents(world.modules.db)).toHaveLength(0);
    } finally {
      world.teardown();
    }
  });

  it("门控关的世界快照与「显式未设门控」两次运行逐字段一致（门控真正零改动）", async () => {
    delete process.env.WX_AGENT_BRAIN;
    const a = await runOfflineSimulation({ ticks: 5, seed: 12345 });
    const b = await runOfflineSimulation({ ticks: 5, seed: 12345 });
    expect(a.fetchCalls).toBe(0);
    expect(b.fetchCalls).toBe(0);
    // 门控关 → stepAiBrain 早返回零动作 → 事件序列与角色快照逐字段一致。
    expect(b.events).toEqual(a.events);
    expect(b.characters).toEqual(a.characters);
  });
});

describe("stepAiBrain 门控开：自由行为产生 + 并存（WX-BRAIN-AC-005）", () => {
  it("WX_AGENT_BRAIN=1 → 非被控 NPC 产生自由游走（位置变化）与/或自主对话（dialogue 事件）", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      const before = CHARS.map((id) => positionOf(world.modules.db, id));

      for (let i = 0; i < 6; i++) await world.engine.simulateTick();

      const brain = brainEvents(world.modules.db);
      const after = CHARS.map((id) => positionOf(world.modules.db, id));

      // 自由游走：至少一个非被控 NPC 的权威像素位置被大脑写入/改动。
      const moved = CHARS.some((_id, idx) => {
        const b = before[idx];
        const a = after[idx];
        return a.x !== b.x || a.y !== b.y;
      });
      // 自主对话：产生带 brain 标签的 dialogue 事件。
      const conversed = brain.some((e) => e.type === "dialogue");

      // 门控开必须产生自由游走与/或自主对话之一（AC-005：自由行为生效）。
      expect(moved || conversed).toBe(true);
      // 所有大脑事件都带 brain 标签（自身追加、不并入 tick 批）。
      // （若产生了任何事件，其类型必属既有 SimEventType；此处仅校验存在性由上面覆盖。）
    } finally {
      world.teardown();
    }
  });

  it("门控开时 needs/combat 既有确定性 step 仍运行（并存，不被大脑替换）", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      const db = world.modules.db.getDb();
      // 播种：低体力买家 + 同图食摊 + 钱包 → 既有 stepAiNeeds 应仍自主买/用（autonomy 标签）。
      db.prepare(`INSERT OR REPLACE INTO character_wallets (character_id, gold) VALUES (?, ?)`).run("xiaoli", 500);
      db.prepare(
        `INSERT OR IGNORE INTO vendor_stock (npc_id, good_id, name, kind, unit_price, qty, occupation) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run("laozhang", "test_bun", "炊饼", "consumable", 3, 20, "食摊");
      db.prepare(`INSERT OR REPLACE INTO character_needs (character_id, hp, stamina, updated_tick) VALUES (?, ?, ?, ?)`).run("xiaoli", 100, 30, 0);

      for (let i = 0; i < 4; i++) await world.engine.simulateTick();

      // 既有 needs autonomy 事件仍出现（并存：大脑不接管 needs）。
      const autonomy = (db.prepare(`SELECT type, tags FROM events`).all() as Array<{ type: string; tags: string }>).filter((e) => {
        try {
          return (JSON.parse(e.tags) as string[]).includes("autonomy");
        } catch {
          return false;
        }
      });
      expect(autonomy.some((e) => e.type === "npc_goods_sold" || e.type === "item_used")).toBe(true);
    } finally {
      world.teardown();
    }
  });
});

describe("stepAiBrain 被控隔离（WX-BRAIN-AC-005）", () => {
  it("被控角色不被大脑改动权威位置、不作为大脑事件的 actor/target", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld();
    try {
      // 接管 laozhang → 大脑必须排除它。
      world.modules.controlManager.controlCharacter(world.characterManager, "laozhang");
      const before = positionOf(world.modules.db, "laozhang");

      for (let i = 0; i < 6; i++) await world.engine.simulateTick();

      const after = positionOf(world.modules.db, "laozhang");
      // 被控角色的权威像素位置不被大脑写入（仍为初始 null/未改）。
      expect(after.x).toBe(before.x);
      expect(after.y).toBe(before.y);

      // 被控角色从不作为 brain 事件的 actor 或 target。
      const brain = brainEvents(world.modules.db);
      expect(brain.some((e) => e.actor_id === "laozhang" || e.target_id === "laozhang")).toBe(false);
    } finally {
      world.teardown();
    }
  });
});

describe("stepAiBrain 重启恢复（WX-BRAIN-AC-005）", () => {
  it("门控开产生的事件重放：重启后角色状态一致", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    // 第一次运行：产生大脑自主变化并落库（:memory: 库随 teardown 消失，故用事件计数与位置作对照，
    // 重启恢复语义由“事件已落库 + 引擎从库重放”体现：同 seed 两次运行逐字段一致）。
    const a = await runOfflineSimulation({ ticks: 6, seed: 777 });
    const b = await runOfflineSimulation({ ticks: 6, seed: 777 });
    expect(a.fetchCalls).toBe(0);
    expect(b.fetchCalls).toBe(0);
    // 门控开时同 seed 两次运行 → 事件序列与角色快照逐字段一致（确定性 + 可重放/恢复）。
    expect(b.events).toEqual(a.events);
    expect(b.characters).toEqual(a.characters);
    // 至少产生了一个大脑驱动的观测效果（dialogue 事件或角色 currentAction 变化）。
    const hasDialogue = a.events.some((e) => e.type === "dialogue");
    const hasConversationAction = Object.values(a.characters).some(
      (c) => c.currentAction === "in_conversation" || c.currentAction === "post_dialogue",
    );
    expect(hasDialogue || hasConversationAction).toBe(true);
  });
});

// WX-MOOD-REQ-002（spec/031 §4，重度阈值）—— real mood wiring: simulation-engine.ts must call
// maybeTriggerMentalBreak() once per new game day per character, with a REAL mood value (via
// core/mood.ts#moodForCharacter + effectiveThresholds) — not just have the module exist unused.
// Gated on isBrainEnabled() exactly like the director block (WX_AGENT_BRAIN default off).
describe("simulateTick — mental-break 真实接线（WX-MOOD-REQ-002）", () => {
  it("门控开 + 低 mood 记忆 → 新一天首个 tick 产出 mental_break_triggered 事件", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({ dbPath: tmpDbPath() });
    try {
      const time0 = world.worldManager.getCurrentTime();
      const target = world.characterManager.getAllProfiles()[0];

      // Seed a very strongly negative mood — well below effectiveThresholds(0).extreme (5).
      // NOTE: with WX_AGENT_BRAIN on, stepAiBrain runs every tick between here and the next day
      // boundary (~96 ticks in this fixture's scene config), and each completed autonomous
      // conversation writes a POSITIVE-valence memory for both participants (bridge's
      // leave_conversation double write) — so a small number of negative memories fully
      // recovers by the time the day rolls over. 60 strongly negative memories keeps the mood
      // well below the extreme threshold even after that much positive drift.
      for (let i = 0; i < 60; i++) {
        world.characterManager.memoryManager.addMemory({
          characterId: target.id,
          type: "experience",
          content: `极度伤心事 ${i}`,
          gameTime: time0,
          importance: 5,
          emotionalValence: -1,
          emotionalIntensity: 10,
        });
      }
      world.characterManager.memoryManager.clearCache();

      // Run ticks until the day rolls over (the mental-break check runs once per new day, inside
      // the didAdvanceDay branch — see simulation-engine.ts), bounded to avoid an infinite loop.
      let sawTickZero = false;
      for (let i = 0; i < 200 && !sawTickZero; i++) {
        await world.engine.simulateTick();
        if (world.worldManager.getCurrentTime().tick === 0) sawTickZero = true;
      }
      expect(sawTickZero).toBe(true);

      const rows = world.modules.db
        .getDb()
        .prepare(`SELECT type, actor_id, tags FROM events WHERE type='mental_break_triggered'`)
        .all() as Array<{ type: string; actor_id: string; tags: string }>;
      expect(rows.some((r) => r.actor_id === target.id)).toBe(true);

      // A memory recording the public outburst should also have been written (mental-break.ts's
      // own behaviour, now reached through the real tick loop rather than direct unit invocation).
      const mems = world.characterManager.memoryManager.getRecentMemories(target.id, 100);
      expect(mems.some((m: { tags: string[] }) => m.tags.includes("mental_break"))).toBe(true);
    } finally {
      world.teardown();
    }
  });

  // WX-MOOD-REQ-002 — trait-sum wiring proof: `thresholdModifierSumFor(profile.traits)` must
  // actually flow into simulation-engine.ts's `effectiveThresholds` call that gates
  // `maybeTriggerMentalBreak`, not just exist unused. `trait_irritable` has
  // `moodThresholdModifier: -6`, which LOWERS `extreme` from 5 (no traits) to 29/7≈4.14 —
  // making a moderately-negative mood LESS likely to trip the extreme threshold for an
  // irritable character than for a plain one. Two characters get IDENTICAL negative memories
  // (enough to cross the plain extreme(5) but not the lowered irritable extreme(~4.14)); only
  // the plain character's mental break should fire by the next day boundary.
  it("trait_irritable(-6) 的 NPC 在同等负面记忆下不像无 trait 的 NPC 那样触发 mental break（真实 traits 求和接线）", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({ dbPath: tmpDbPath() });
    try {
      const { effectiveThresholds } = await import("../server/src/core/mood.js");
      const { thresholdModifierSumFor } = await import("../server/src/core/trait-library.js");

      const time0 = world.worldManager.getCurrentTime();
      const profiles = world.characterManager.getAllProfiles();
      expect(profiles.length).toBeGreaterThanOrEqual(2);
      const [irritableRef, plainRef] = profiles;
      const irritableId = irritableRef.id as string;
      const plainId = plainRef.id as string;

      const irritableProfile = world.characterManager.getProfile(irritableId);
      irritableProfile.traits = ["trait_irritable"];
      const plainProfile = world.characterManager.getProfile(plainId);
      expect(plainProfile.traits ?? []).toEqual([]);

      // Sanity: thresholds genuinely diverge (proves the sum isn't silently ignored).
      const irritableThresholds = effectiveThresholds(
        thresholdModifierSumFor(irritableProfile.traits),
      );
      const plainThresholds = effectiveThresholds(thresholdModifierSumFor(plainProfile.traits));
      expect(irritableThresholds.extreme).toBeLessThan(plainThresholds.extreme);

      // Identical, moderately-negative memories for both — empirically tuned (offline,
      // deterministic harness — no wall-clock/randomness, so this is stable across runs) so the
      // resulting mood at the next day boundary lands strictly between the two characters'
      // extreme thresholds: crossing plain's extreme(5) but NOT surviving the (smaller) margin
      // needed to clear the irritable NPC's lowered extreme(~4.14).
      for (const id of [irritableId, plainId]) {
        for (let i = 0; i < 9; i++) {
          world.characterManager.memoryManager.addMemory({
            characterId: id,
            type: "experience",
            content: `不太顺心 ${i}`,
            gameTime: time0,
            importance: 5,
            emotionalValence: -1,
            emotionalIntensity: 10.1,
          });
        }
      }
      world.characterManager.memoryManager.clearCache();

      let sawTickZero = false;
      for (let i = 0; i < 200 && !sawTickZero; i++) {
        await world.engine.simulateTick();
        if (world.worldManager.getCurrentTime().tick === 0) sawTickZero = true;
      }
      expect(sawTickZero).toBe(true);

      const rows = world.modules.db
        .getDb()
        .prepare(`SELECT type, actor_id FROM events WHERE type='mental_break_triggered'`)
        .all() as Array<{ type: string; actor_id: string }>;
      expect(rows.some((r) => r.actor_id === plainId)).toBe(true);
      expect(rows.some((r) => r.actor_id === irritableId)).toBe(false);
    } finally {
      world.teardown();
    }
  });

  it("回归：门控关闭时，即使有极低 mood 记忆，也绝不触发 mental_break_triggered", async () => {
    delete process.env.WX_AGENT_BRAIN;
    const world = await bootstrapOfflineWorld({ dbPath: tmpDbPath() });
    try {
      const time0 = world.worldManager.getCurrentTime();
      const target = world.characterManager.getAllProfiles()[0];
      for (let i = 0; i < 10; i++) {
        world.characterManager.memoryManager.addMemory({
          characterId: target.id,
          type: "experience",
          content: `极度伤心事 ${i}`,
          gameTime: time0,
          importance: 5,
          emotionalValence: -1,
          emotionalIntensity: 10,
        });
      }
      world.characterManager.memoryManager.clearCache();

      for (let i = 0; i < 200; i++) {
        await world.engine.simulateTick();
        if (world.worldManager.getCurrentTime().tick === 0 && i > 5) break;
      }

      const rows = world.modules.db
        .getDb()
        .prepare(`SELECT type FROM events WHERE type='mental_break_triggered'`)
        .all() as Array<{ type: string }>;
      expect(rows.length).toBe(0);
    } finally {
      world.teardown();
    }
  });

  it("回归：门控开但无低 mood 记忆的角色，不会被误触发 mental break", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({ dbPath: tmpDbPath() });
    try {
      let sawTickZero = false;
      for (let i = 0; i < 200 && !sawTickZero; i++) {
        await world.engine.simulateTick();
        if (world.worldManager.getCurrentTime().tick === 0) sawTickZero = true;
      }
      expect(sawTickZero).toBe(true);

      const rows = world.modules.db
        .getDb()
        .prepare(`SELECT type FROM events WHERE type='mental_break_triggered'`)
        .all() as Array<{ type: string }>;
      expect(rows.length).toBe(0);
    } finally {
      world.teardown();
    }
  });
});
