// test/plan-multimap.test.ts
// WX-PLAN-REQ-009 / -010 — 真机冒烟 bug 复现与修复验证：
//  (a) 多图世界（结构同 structure-play：顶层无 worldSize/mainAreaPoints，per-map 1024×1024 +
//      各图一个 (512,512) mainAreaPoint）门控开跑 ≥48 tick，任何 NPC 都不得被搬到距原点 <64px
//      （修复前：全局 bounds 退化为 32×32 → 全员聚到 (1..30)² 左上角）。
//  (b) plan-follow 目标必须在 NPC 所在图界内。
//  (c) 计划段落产生 action_start/action_end（data.actionType="plan_segment"，data.actionName=
//      段落 plan 文案）事件，日记作息节可用；门控关零 plan_segment 事件。

import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";
import { createMultimapWorldDir } from "./helpers/multimap-world.js";

const ORIGIN_EXCLUSION_PX = 64;
const TICKS = 48;

afterEach(() => {
  delete process.env.WX_AGENT_BRAIN;
});

function positions(db: any): { id: string; x: number | null; y: number | null; mapId: string | null }[] {
  return (
    db
      .getDb()
      .prepare(`SELECT character_id as id, x, y, map_id as mapId FROM character_states`)
      .all() as { id: string; x: number | null; y: number | null; mapId: string | null }[]
  );
}

function planSegmentEvents(db: any): { type: string; actor_id: string; data: string }[] {
  return (
    db.getDb().prepare(`SELECT type, actor_id, data FROM events`).all() as {
      type: string;
      actor_id: string;
      data: string;
    }[]
  ).filter((e) => {
    try {
      return JSON.parse(e.data)?.actionType === "plan_segment";
    } catch {
      return false;
    }
  });
}

describe("WX-PLAN-REQ-009 — 多图世界坐标不退化（真机 bug 复现）", () => {
  it(`AC-009.1/.2 — 门控开跑 ${TICKS} tick：无 NPC 落在距原点 <${ORIGIN_EXCLUSION_PX}px；位置在所属图界内`, async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const worldDir = createMultimapWorldDir();
    const world = await bootstrapOfflineWorld({ worldDir });
    try {
      const { __resetPlanningCacheForTests } = await import(
        "../server/src/agent-brain/planning-step.js"
      );
      __resetPlanningCacheForTests();

      for (let i = 0; i < TICKS; i++) await world.engine.simulateTick();

      const pos = positions(world.modules.db);
      const placed = pos.filter((p) => p.x !== null && p.y !== null);
      // 大脑开着跑了 48 tick，至少应有 NPC 被移动过（否则测试没有覆盖移动路径）。
      expect(placed.length).toBeGreaterThan(0);

      for (const p of placed) {
        const dist = Math.hypot(p.x!, p.y!);
        // 修复前：全员聚到 (1..30)² → dist < 43 → 违反本断言（复现即失败）。
        expect(dist, `${p.id}@${p.mapId} (${p.x},${p.y}) 距原点 ${dist.toFixed(1)}px`).toBeGreaterThanOrEqual(
          ORIGIN_EXCLUSION_PX,
        );
        // AC-009.2 — 位置在所属图（1024×1024）界内。
        expect(p.x!).toBeGreaterThanOrEqual(0);
        expect(p.y!).toBeGreaterThanOrEqual(0);
        expect(p.x!).toBeLessThan(1024);
        expect(p.y!).toBeLessThan(1024);
      }
      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
      fs.rmSync(worldDir, { recursive: true, force: true });
    }
  });

  it("AC-009.4 — 门控关：多图世界跑 tick 不写任何位置、无 plan_segment 事件（基线不变）", async () => {
    delete process.env.WX_AGENT_BRAIN;
    const worldDir = createMultimapWorldDir();
    const world = await bootstrapOfflineWorld({ worldDir });
    try {
      for (let i = 0; i < 6; i++) await world.engine.simulateTick();
      const pos = positions(world.modules.db);
      // 门控关 → 大脑不跑 → 无人被写入像素位置。
      expect(pos.every((p) => p.x === null && p.y === null)).toBe(true);
      expect(planSegmentEvents(world.modules.db)).toHaveLength(0);
    } finally {
      world.teardown();
      fs.rmSync(worldDir, { recursive: true, force: true });
    }
  });
});

describe("WX-PLAN-REQ-010 — 计划段落事件（日记数据源）", () => {
  it(`AC-010.1/.2 — 跑 ${TICKS} tick（跨多个段落边界）：每 NPC 产生 plan_segment 的 action_start/action_end，actionName=段落文案`, async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const worldDir = createMultimapWorldDir();
    const world = await bootstrapOfflineWorld({ worldDir });
    try {
      const { __resetPlanningCacheForTests } = await import(
        "../server/src/agent-brain/planning-step.js"
      );
      __resetPlanningCacheForTests();

      for (let i = 0; i < TICKS; i++) await world.engine.simulateTick();

      const events = planSegmentEvents(world.modules.db);
      const starts = events.filter((e) => e.type === "action_start");
      const ends = events.filter((e) => e.type === "action_end");

      // WX-PLAN-AC-005.5 — 引擎 per-tick reactive_decision 受唤醒制约束：门控开时每 NPC 的
      // 非 plan_segment action_start（旧决策波产物，≈每 tick 一条）必须 < tick 数的一半。
      const legacyStarts = (
        world.modules.db
          .getDb()
          .prepare(`SELECT actor_id, data FROM events WHERE type='action_start'`)
          .all() as { actor_id: string; data: string }[]
      ).filter((e) => {
        try {
          return JSON.parse(e.data)?.actionType !== "plan_segment";
        } catch {
          return true;
        }
      });
      const byActor = new Map<string, number>();
      for (const e of legacyStarts) byActor.set(e.actor_id, (byActor.get(e.actor_id) ?? 0) + 1);
      for (const [actor, count] of byActor) {
        expect(count, `NPC ${actor} 旧决策波 action_start 应被唤醒制约束`).toBeLessThan(TICKS / 2);
      }
      expect(starts.length).toBeGreaterThan(0);
      // 48 tick 从 08:00 起跨 morning→midday→afternoon ≥2 个边界 → 应有 action_end。
      expect(ends.length).toBeGreaterThan(0);

      // 每个有 dailyPlan 的 NPC 至少一条 action_start，且 actionName 等于其计划某段的 plan 文案。
      const rows = world.modules.db
        .getDb()
        .prepare(`SELECT character_id, daily_plan FROM character_states WHERE daily_plan IS NOT NULL`)
        .all() as { character_id: string; daily_plan: string }[];
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        const mine = starts.filter((e) => e.actor_id === row.character_id);
        expect(mine.length, `NPC ${row.character_id} 应有 plan_segment action_start`).toBeGreaterThan(0);
        const planTexts = new Set(
          (JSON.parse(row.daily_plan).items as { plan: string }[]).map((i) => i.plan),
        );
        for (const e of mine) {
          const name = JSON.parse(e.data).actionName;
          expect(typeof name).toBe("string");
          expect(name.length).toBeGreaterThan(0);
          expect(planTexts.has(name), `actionName「${name}」应来自计划段落文案`).toBe(true);
        }
      }
    } finally {
      world.teardown();
      fs.rmSync(worldDir, { recursive: true, force: true });
    }
  });
});
