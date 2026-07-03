// test/director-seeds.test.ts
// WX-DIR-REQ-001/002 — 种子事件库 + 纯选取函数（averageDailyDramaScore/pickDirectorSeed）。
// 零 IO：不启动世界、不碰数据库。Spec: spec/023-living-town-director.md.

import { describe, it, expect } from "vitest";
import { DIRECTOR_SEEDS, pickDirectorSeed, hashString } from "../server/src/simulation/director-seeds.js";
import { averageDramaScorePerEvent } from "../server/src/simulation/director.js";
import type { SimulationEvent } from "../server/src/types/index.js";

describe("DIRECTOR_SEEDS — 种子事件库", () => {
  it("至少 6 条种子，每条 id 唯一、有非空 broadcast、tags 非空", () => {
    expect(DIRECTOR_SEEDS.length).toBeGreaterThanOrEqual(6);
    const ids = new Set(DIRECTOR_SEEDS.map((s) => s.id));
    expect(ids.size).toBe(DIRECTOR_SEEDS.length);
    for (const seed of DIRECTOR_SEEDS) {
      expect(seed.broadcast.length).toBeGreaterThan(0);
      expect(seed.tags.length).toBeGreaterThan(0);
      expect(["global", "map"]).toContain(seed.scope);
    }
  });

  it("至少一条种子含 memoryInjections，且 importance 落在 6-8 区间", () => {
    const withInjections = DIRECTOR_SEEDS.filter((s) => (s.memoryInjections?.length ?? 0) > 0);
    expect(withInjections.length).toBeGreaterThan(0);
    for (const seed of withInjections) {
      for (const inj of seed.memoryInjections!) {
        expect(inj.importance).toBeGreaterThanOrEqual(6);
        expect(inj.importance).toBeLessThanOrEqual(8);
        expect(inj.content.length).toBeGreaterThan(0);
      }
    }
  });
});

describe("pickDirectorSeed — 确定性选取 + 冷却排除", () => {
  it("usedRecently 含全部种子 id → 返回 null", () => {
    const allIds = DIRECTOR_SEEDS.map((s) => s.id);
    expect(pickDirectorSeed(DIRECTOR_SEEDS, allIds, 42)).toBeNull();
  });

  it("空种子库 → 返回 null（不抛）", () => {
    expect(pickDirectorSeed([], [], 1)).toBeNull();
  });

  it("同输入 → 逐字节同输出（确定性）", () => {
    const a = pickDirectorSeed(DIRECTOR_SEEDS, ["cargo_theft"], 777);
    const b = pickDirectorSeed(DIRECTOR_SEEDS, ["cargo_theft"], 777);
    expect(a).toEqual(b);
    expect(a).not.toBeNull();
  });

  it("不同 seedNum 可选中不同种子（量化：遍历一批种子数验证覆盖 >1 个不同 id）", () => {
    const picked = new Set<string>();
    for (let n = 0; n < 50; n++) {
      const s = pickDirectorSeed(DIRECTOR_SEEDS, [], n * 9973);
      if (s) picked.add(s.id);
    }
    expect(picked.size).toBeGreaterThan(1);
  });

  it("排除已用种子后仍从剩余池确定性选取（结果不在 usedRecently 中）", () => {
    const used = [DIRECTOR_SEEDS[0].id, DIRECTOR_SEEDS[1].id];
    for (let n = 0; n < 20; n++) {
      const s = pickDirectorSeed(DIRECTOR_SEEDS, used, n);
      if (s) expect(used).not.toContain(s.id);
    }
  });
});

describe("hashString — 稳定哈希", () => {
  it("同字符串 → 同哈希；不同字符串大概率不同哈希", () => {
    expect(hashString("a|b|1")).toBe(hashString("a|b|1"));
    expect(hashString("a|b|1")).not.toBe(hashString("a|b|2"));
  });
});

function ev(dramScore: number, day = 1, tick = 0): SimulationEvent {
  return {
    id: `e${Math.random()}`,
    gameDay: day,
    gameTick: tick,
    type: "event_triggered",
    location: "global",
    data: {},
    dramScore,
    tags: [],
  };
}

describe("averageDramaScorePerEvent — 纯函数逐事件均值", () => {
  it("空输入 → 0（不抛、不产生 NaN）", () => {
    expect(averageDramaScorePerEvent([])).toBe(0);
  });

  it("手算均值与函数输出逐位相等", () => {
    const events = [ev(3, 1), ev(5, 1), ev(2, 2), ev(0, 2)];
    // sum = 3+5+2+0 = 10; 4 events → per-event mean = 2.5
    expect(averageDramaScorePerEvent(events)).toBe(2.5);
  });

  it("量化校准（阈值 2.0 两侧均可达）：真实世界形态（大量 0 分事件 + 少量对话完成 3 分）落在阈值下", () => {
    // 10 events at 0 (turn phases / passive) + 2 completes at 3 → mean 0.5 < 2.0 (低迷 → 触发)
    const flat = [...Array(10)].map(() => ev(0)).concat([ev(3), ev(3)]);
    expect(averageDramaScorePerEvent(flat)).toBeLessThan(2.0);
    // 4 dramatic completes (conflict/betrayal-tagged, 5 each) + 4 at 0 → mean 2.5 ≥ 2.0 (不触发)
    const dramatic = [ev(5), ev(5), ev(5), ev(5), ev(0), ev(0), ev(0), ev(0)];
    expect(averageDramaScorePerEvent(dramatic)).toBeGreaterThanOrEqual(2.0);
  });

  it("dramScore 缺省（undefined）视为 0", () => {
    const events: SimulationEvent[] = [
      { id: "e1", gameDay: 1, gameTick: 0, type: "movement", location: "x", data: {}, tags: [] },
    ];
    expect(averageDramaScorePerEvent(events)).toBe(0);
  });
});
