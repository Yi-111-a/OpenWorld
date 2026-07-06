// test/director-trigger.test.ts
// WX-DIR-REQ-001/002 — maybeDirect() 门控 + drama 低迷触发 + 冷却 + 在线润色回退。
// Spec: spec/023-living-town-director.md.

import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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

  it("WX_AGENT_BRAIN=1 但 gameTime.day<3（不足 2 个真实历史日）→ 数据不足不触发", async () => {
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
      // day===2 的回看区间是 [0,1]——day 0 是不存在的虚构日（世界从 day 1 起算，见
      // WorldManager.getCurrentTime），只有 day 1 一个真实历史日，不构成"最近 2 游戏日"，
      // 故同样应判定为数据不足（回归 off-by-one：曾经允许 day===2 仅凭 1 个真实日就触发，
      // 在 test/experiment-bar-night.test.ts 的活跑实验里被证实会打断八卦扩散度量）。
      const r2 = await maybeDirect({
        worldManager: world.worldManager,
        characterManager: world.characterManager,
        gameTime: { day: 2, tick: 0 },
        seeds: TINY_SEEDS,
      });
      expect(r0.triggered).toBe(false);
      expect(r1.triggered).toBe(false);
      expect(r2.triggered).toBe(false);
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

describe("maybeDirect — 引擎接线：simulateTick 实际驱动多游戏日（回归 §1.3 死代码 bug）", () => {
  // 本描述块驱动真实 simulateTick() 循环跨越多个游戏日边界，而不是像上面各用例那样直接单测
  // maybeDirect() 本身——此前 simulation-engine.ts 的接线条件是 `gameTime.tick===0`，但
  // `didAdvanceDay===true` 分支恒先 return，导致该条件在任何真实 tick 循环中都不可达
  // （只有 director-trigger.test.ts 直接调用 maybeDirect() 才能触发，从未在活跑世界里真正
  // 发生过）。这里的用例专门覆盖"经由 simulateTick() 真实推进游戏日"这条链路。
  afterEach(() => {
    delete process.env.WX_AGENT_BRAIN;
  });

  const TICKS_PER_DAY = 96; // test/fixtures/baseline-world: 15 分钟/tick、closed 场景 → 96 tick/天。

  let dbCounter = 0;
  function dbPathFor(label: string): string {
    dbCounter++;
    return path.join(os.tmpdir(), `wx-director-sim-${label}-${Date.now()}-${dbCounter}.sqlite`);
  }

  it("驱动 3 个游戏日的真实 simulateTick 循环 → 落库出现 tags 含 director 的 event_triggered 行", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    // 跨游戏日边界会触发日终快照（snapshot-store 按 DB 文件复制实现），:memory: 库无法被复制
    // （同 test/quest-lifecycle.test.ts 的既有模式），须用临时目录里的真实文件路径。
    const dbPath = dbPathFor("fires");
    const world = await bootstrapOfflineWorld({ dbPath });
    try {
      // 开局 2 游戏日历史为空（baseline-world 两个角色默认不产生高 drama 对话/事件），
      // 应在第 3 天的日边界满足"连续 2 日低迷"触发条件。
      for (let i = 0; i < TICKS_PER_DAY * 3; i++) {
        await world.engine.simulateTick();
      }
      expect(world.worldManager.getCurrentTime().day).toBeGreaterThanOrEqual(3);

      const rows = world.modules.db
        .getDb()
        .prepare(
          `SELECT game_day, tags FROM events WHERE type='event_triggered' AND tags LIKE '%"director"%'`,
        )
        .all() as { game_day: number; tags: string }[];

      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(JSON.parse(row.tags)).toContain("director");
        expect(JSON.parse(row.tags)).toContain("seeded_event");
      }
      // 事件必须只落库一次——回归"push 进 events 批被 finalizeTickEvents 二次 appendEvents
      // 导致同一 id 主键冲突"这一类 bug（若曾经复发，上面的 simulateTick 循环本身就会先抛出
      // SQLITE_CONSTRAINT 错误而让本用例失败，走不到这里）。
      const ids = world.modules.db
        .getDb()
        .prepare(`SELECT id FROM events WHERE type='event_triggered' AND tags LIKE '%"director"%'`)
        .all() as { id: string }[];
      expect(new Set(ids.map((r) => r.id)).size).toBe(ids.length);
    } finally {
      world.teardown();
      fs.rmSync(dbPath, { force: true });
    }
  }, 60_000);

  it("门控关（WX_AGENT_BRAIN 未设置）→ 驱动 3 游戏日，maybeDirect 从不产生 director 事件", async () => {
    delete process.env.WX_AGENT_BRAIN;
    const dbPath = dbPathFor("gated-off");
    const world = await bootstrapOfflineWorld({ dbPath });
    try {
      for (let i = 0; i < TICKS_PER_DAY * 3; i++) {
        await world.engine.simulateTick();
      }
      expect(world.worldManager.getCurrentTime().day).toBeGreaterThanOrEqual(3);

      const rows = world.modules.db
        .getDb()
        .prepare(`SELECT id FROM events WHERE type='event_triggered' AND tags LIKE '%"director"%'`)
        .all();
      expect(rows.length).toBe(0);
    } finally {
      world.teardown();
      fs.rmSync(dbPath, { force: true });
    }
  }, 60_000);
});
