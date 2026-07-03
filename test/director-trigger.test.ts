// test/director-trigger.test.ts
// WX-DIR-REQ-001/002 — maybeDirect() 门控 + drama 低迷触发 + 冷却 + 在线润色回退。
// Spec: spec/023-living-town-director.md.

import { describe, it, expect, afterEach } from "vitest";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";
import type { DirectorSeedEvent } from "../server/src/simulation/director-seeds.js";

afterEach(() => {
  delete process.env.WX_AGENT_BRAIN;
});

const TINY_SEEDS: DirectorSeedEvent[] = [
  {
    id: "seed_a",
    broadcast: "测试广播甲",
    scope: "global",
    tags: ["test"],
    memoryInjections: [{ content: "记忆甲", importance: 7 }],
  },
  {
    id: "seed_b",
    broadcast: "测试广播乙",
    scope: "global",
    tags: ["test"],
  },
];

describe("maybeDirect — 门控", () => {
  it("WX_AGENT_BRAIN 未设置 → 不触发，不读取任何世界状态", async () => {
    delete process.env.WX_AGENT_BRAIN;
    const world = await bootstrapOfflineWorld({});
    try {
      const { maybeDirect } = await import("../server/src/simulation/director.js");
      const result = await maybeDirect({
        worldManager: world.worldManager,
        characterManager: world.characterManager,
        gameTime: { day: 5, tick: 0 },
        seeds: TINY_SEEDS,
      });
      expect(result).toEqual({ triggered: false, memoriesWritten: 0 });
    } finally {
      world.teardown();
    }
  });

  it("WX_AGENT_BRAIN=1 但 gameTime.day<2 → 数据不足不触发", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({});
    try {
      const { maybeDirect } = await import("../server/src/simulation/director.js");
      const r0 = await maybeDirect({
        worldManager: world.worldManager,
        characterManager: world.characterManager,
        gameTime: { day: 0, tick: 0 },
        seeds: TINY_SEEDS,
      });
      const r1 = await maybeDirect({
        worldManager: world.worldManager,
        characterManager: world.characterManager,
        gameTime: { day: 1, tick: 0 },
        seeds: TINY_SEEDS,
      });
      expect(r0.triggered).toBe(false);
      expect(r1.triggered).toBe(false);
    } finally {
      world.teardown();
    }
  });
});

describe("maybeDirect — drama 低迷触发 + 记忆注入", () => {
  it("连续 2 天零事件（drama=0<阈值）→ 第 3 天触发，产生 event_triggered + 记忆", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({});
    try {
      const { maybeDirect } = await import("../server/src/simulation/director.js");
      const result = await maybeDirect({
        worldManager: world.worldManager,
        characterManager: world.characterManager,
        gameTime: { day: 3, tick: 0 },
        seeds: TINY_SEEDS,
      });
      expect(result.triggered).toBe(true);
      expect(result.event?.type).toBe("event_triggered");
      expect(result.event?.tags).toContain("director");
      expect(result.event?.tags).toContain("seeded_event");
      // The persisted event should be readable back from the event store.
      const rows = world.modules.db
        .getDb()
        .prepare(`SELECT type, tags FROM events WHERE type='event_triggered'`)
        .all() as { type: string; tags: string }[];
      expect(rows.length).toBeGreaterThan(0);
      expect(JSON.parse(rows[0].tags)).toContain("director");
    } finally {
      world.teardown();
    }
  });

  it("种子含 memoryInjections（无 targetRoleKeyword）→ 全体角色各获一条记忆", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({});
    try {
      const { maybeDirect } = await import("../server/src/simulation/director.js");
      // Force seed_a (the one with memoryInjections) by excluding seed_b via a 1-element pool.
      const result = await maybeDirect({
        worldManager: world.worldManager,
        characterManager: world.characterManager,
        gameTime: { day: 3, tick: 0 },
        seeds: [TINY_SEEDS[0]],
      });
      expect(result.triggered).toBe(true);
      expect(result.seedId).toBe("seed_a");
      const profiles = world.characterManager.getAllProfiles();
      expect(result.memoriesWritten).toBe(profiles.length);
      for (const p of profiles) {
        const mems = world.characterManager.memoryManager.getRecentMemories(p.id, 50);
        expect(mems.some((m: { content: string }) => m.content === "记忆甲")).toBe(true);
      }
    } finally {
      world.teardown();
    }
  });

  it("drama 达标（高分事件）→ 不触发", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({});
    try {
      const { maybeDirect } = await import("../server/src/simulation/director.js");
      // Seed a high-dramScore event within the lookback window (day 1..2).
      world.modules.eventStore.appendEvent({
        id: "high_drama_1",
        gameDay: 1,
        gameTick: 0,
        type: "event_triggered",
        location: "global",
        data: {},
        dramScore: 10,
        tags: [],
      });
      const result = await maybeDirect({
        worldManager: world.worldManager,
        characterManager: world.characterManager,
        gameTime: { day: 3, tick: 0 },
        seeds: TINY_SEEDS,
      });
      expect(result.triggered).toBe(false);
    } finally {
      world.teardown();
    }
  });
});

describe("maybeDirect — 确定性 + 7 日冷却", () => {
  it("同一 (worldSeed, gameDay) 重复调用（无副作用差异）→ 选中的 seedId 相同", async () => {
    // Sequential (not concurrent) bootstraps: the harness's DB/world-manager modules are
    // module-level singletons (server/src/store/db.ts), so two live instances cannot coexist —
    // each world must be fully torn down before the next is bootstrapped.
    process.env.WX_AGENT_BRAIN = "1";
    const { maybeDirect } = await import("../server/src/simulation/director.js");

    const worldA = await bootstrapOfflineWorld({});
    const rA = await maybeDirect({
      worldManager: worldA.worldManager,
      characterManager: worldA.characterManager,
      gameTime: { day: 3, tick: 0 },
      seeds: TINY_SEEDS,
    });
    worldA.teardown();

    const worldB = await bootstrapOfflineWorld({});
    const rB = await maybeDirect({
      worldManager: worldB.worldManager,
      characterManager: worldB.characterManager,
      gameTime: { day: 3, tick: 0 },
      seeds: TINY_SEEDS,
    });
    worldB.teardown();

    expect(rA.seedId).toBe(rB.seedId);
  });

  it("同一种子 7 游戏日内不重复；池耗尽 → 后续不触发（不抛）", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({});
    try {
      const { maybeDirect } = await import("../server/src/simulation/director.js");
      const seenIds = new Set<string>();
      // Day 3..9 (7 consecutive triggers): with only 2 seeds and a 7-day cooldown, by the
      // 3rd trigger the pool should be exhausted (both seeds used within the last 7 days).
      const days = [3, 4, 5, 6, 7, 8, 9];
      let triggeredCount = 0;
      let nullCount = 0;
      for (const day of days) {
        const r = await maybeDirect({
          worldManager: world.worldManager,
          characterManager: world.characterManager,
          gameTime: { day, tick: 0 },
          seeds: TINY_SEEDS,
        });
        if (r.triggered) {
          expect(seenIds.has(r.seedId!)).toBe(false); // no repeat within the window
          seenIds.add(r.seedId!);
          triggeredCount++;
        } else {
          nullCount++;
        }
      }
      expect(triggeredCount).toBe(2); // both seeds used exactly once
      expect(nullCount).toBeGreaterThan(0); // pool exhausted → later calls degrade to no-op
    } finally {
      world.teardown();
    }
  });
});

describe("maybeDirect — 在线润色回退", () => {
  it("polishClient 抛出 → 事件 description 回退模板文案，仍 triggered", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({});
    try {
      const { maybeDirect } = await import("../server/src/simulation/director.js");
      const result = await maybeDirect({
        worldManager: world.worldManager,
        characterManager: world.characterManager,
        gameTime: { day: 3, tick: 0 },
        seeds: [TINY_SEEDS[1]],
        polishClient: {
          polish: async () => {
            throw new Error("boom");
          },
        },
      });
      expect(result.triggered).toBe(true);
      expect(result.event?.data.description).toBe("测试广播乙");
    } finally {
      world.teardown();
    }
  });

  it("polishClient 成功 → 事件 description 用润色后的文案", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({});
    try {
      const { maybeDirect } = await import("../server/src/simulation/director.js");
      const result = await maybeDirect({
        worldManager: world.worldManager,
        characterManager: world.characterManager,
        gameTime: { day: 3, tick: 0 },
        seeds: [TINY_SEEDS[1]],
        polishClient: { polish: async () => "润色后的广播文案" },
      });
      expect(result.triggered).toBe(true);
      expect(result.event?.data.description).toBe("润色后的广播文案");
    } finally {
      world.teardown();
    }
  });
});
