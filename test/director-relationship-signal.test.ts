// test/director-relationship-signal.test.ts
// WX-DIR-REQ-003（spec/023 扩展，见 server/src/simulation/director.ts 头部注释）——
// 导演系统触发条件扩展：关系对跌向"仇人"/正在回暖、或全镇 mood 均值持续低迷，也能触发
// （不只是 drama 低迷），且命中时优先选主题化种子（贴题：public_feud/reconciliation_chance）。
//
// Mirrors test/director-trigger.test.ts's harness usage + pure-function test style
// (test/director-seeds.test.ts) for the new pure functions in director.ts.

import { describe, it, expect, afterEach } from "vitest";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";
import {
  evaluateRelationshipSignal,
  evaluateTownMoodSignal,
} from "../server/src/simulation/director.js";
import {
  pickThemedDirectorSeed,
  DIRECTOR_SEEDS,
} from "../server/src/simulation/director-seeds.js";
import type { RelationshipRow } from "../server/src/store/relationship-store.js";

afterEach(() => {
  delete process.env.WX_AGENT_BRAIN;
});

function relRow(fromId: string, toId: string, affinity: number): RelationshipRow {
  return {
    fromId,
    toId,
    affinity,
    familiarity: 20,
    label: affinity <= -50 ? "仇人" : "熟人",
    labelIsFixed: false,
    dailyKey: null,
    dailyAffinityUsed: 0,
    dailyFamiliarityUsed: 0,
  };
}

describe("evaluateRelationshipSignal — 纯函数", () => {
  it("好感 <= 仇人阈值(-50) → 归入 conflictPairs", () => {
    const signal = evaluateRelationshipSignal([relRow("a", "b", -60)]);
    expect(signal.conflictPairs).toHaveLength(1);
    expect(signal.conflictPairs[0]).toMatchObject({ aId: "a", bId: "b", affinity: -60 });
    expect(signal.reconciliationPairs).toHaveLength(0);
  });

  it("好感刚好等于 -50（含端点）→ 归入 conflictPairs", () => {
    const signal = evaluateRelationshipSignal([relRow("a", "b", -50)]);
    expect(signal.conflictPairs).toHaveLength(1);
  });

  it("好感已脱离仇人区间但仍明显偏负（如 -30）→ 归入 reconciliationPairs", () => {
    const signal = evaluateRelationshipSignal([relRow("a", "b", -30)]);
    expect(signal.conflictPairs).toHaveLength(0);
    expect(signal.reconciliationPairs).toHaveLength(1);
    expect(signal.reconciliationPairs[0]).toMatchObject({ aId: "a", bId: "b", affinity: -30 });
  });

  it("好感正常（陌生人/熟人区间，如 0 或 15）→ 两个信号都不命中", () => {
    const signal = evaluateRelationshipSignal([relRow("a", "b", 0), relRow("c", "d", 15)]);
    expect(signal.conflictPairs).toHaveLength(0);
    expect(signal.reconciliationPairs).toHaveLength(0);
  });

  it("同一对角色的双向行都命中 → 去重为一对（按字典序 aId/bId 归一）", () => {
    const signal = evaluateRelationshipSignal([
      relRow("zed", "abe", -60),
      relRow("abe", "zed", -70),
    ]);
    expect(signal.conflictPairs).toHaveLength(1);
  });

  it("空输入 → 两个信号都为空数组，不抛", () => {
    const signal = evaluateRelationshipSignal([]);
    expect(signal.conflictPairs).toEqual([]);
    expect(signal.reconciliationPairs).toEqual([]);
  });
});

describe("evaluateTownMoodSignal — 纯函数", () => {
  it("均值低于阈值 → true", () => {
    expect(evaluateTownMoodSignal([10, 20, 15], 35)).toBe(true);
  });

  it("均值不低于阈值 → false", () => {
    expect(evaluateTownMoodSignal([50, 60, 70], 35)).toBe(false);
  });

  it("空数组 → false（没有角色不算全镇低迷）", () => {
    expect(evaluateTownMoodSignal([], 35)).toBe(false);
  });
});

describe("pickThemedDirectorSeed — 按主题过滤选取", () => {
  it("conflict 主题 → 只从 relationshipTheme==='conflict' 的种子里选", () => {
    const seed = pickThemedDirectorSeed(DIRECTOR_SEEDS, [], 1, "conflict");
    expect(seed).not.toBeNull();
    expect(seed!.relationshipTheme).toBe("conflict");
  });

  it("reconciliation 主题 → 只从 relationshipTheme==='reconciliation' 的种子里选", () => {
    const seed = pickThemedDirectorSeed(DIRECTOR_SEEDS, [], 1, "reconciliation");
    expect(seed).not.toBeNull();
    expect(seed!.relationshipTheme).toBe("reconciliation");
  });

  it("该主题全部在冷却中 → 返回 null", () => {
    const conflictIds = DIRECTOR_SEEDS.filter((s) => s.relationshipTheme === "conflict").map(
      (s) => s.id,
    );
    expect(pickThemedDirectorSeed(DIRECTOR_SEEDS, conflictIds, 1, "conflict")).toBeNull();
  });
});

describe("maybeDirect — 关系冲突信号触发贴题种子（回归：drama 达标本不会触发，但关系信号命中仍触发）", () => {
  it("构造仇人关系对 + drama 达标（高分事件）→ 仍触发，选中 public_feud 且描述含双方姓名", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({});
    try {
      const { maybeDirect } = await import("../server/src/simulation/director.js");
      // 高 drama 事件：若只看既有 drama 判定，本不应触发。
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
        getRelationships: () => [relRow("laozhang", "xiaoli", -60)],
      });

      expect(result.triggered).toBe(true);
      expect(result.seedId).toBe("public_feud");
      expect(result.triggerReason).toBe("relationship_conflict");
      expect(result.event?.data.description).toContain("老张");
      expect(result.event?.data.description).toContain("小李");
      expect(result.event?.data.description).not.toContain("{a}");
      expect(result.event?.data.description).not.toContain("{b}");
      expect(result.event?.data.relatedCharacterIds).toEqual(
        expect.arrayContaining(["laozhang", "xiaoli"]),
      );

      // 记忆注入的 {a}/{b} 同样被替换。
      const mems = world.characterManager.memoryManager.getRecentMemories("laozhang", 50);
      expect(
        mems.some(
          (m: { content: string }) =>
            m.content.includes("老张") && m.content.includes("小李") && !m.content.includes("{a}"),
        ),
      ).toBe(true);
    } finally {
      world.teardown();
    }
  });
});

describe("maybeDirect — 关系回暖信号触发贴题种子", () => {
  it("构造回暖中关系对（好感 -30，脱离仇人区但仍偏负）→ 触发 reconciliation_chance", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({});
    try {
      const { maybeDirect } = await import("../server/src/simulation/director.js");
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
        getRelationships: () => [relRow("laozhang", "xiaoli", -30)],
      });

      expect(result.triggered).toBe(true);
      expect(result.seedId).toBe("reconciliation_chance");
      expect(result.triggerReason).toBe("relationship_reconciliation");
      expect(result.event?.data.description).toContain("老张");
      expect(result.event?.data.description).toContain("小李");
    } finally {
      world.teardown();
    }
  });
});

describe("maybeDirect — 全镇 mood 持续低迷触发（drama 不低迷时也能触发）", () => {
  it("mood 均值远低于 minor 阈值 + drama 达标 → 仍触发（选中普通种子池，triggerReason=town_mood）", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({});
    try {
      const { maybeDirect } = await import("../server/src/simulation/director.js");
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
        getRelationships: () => [],
        moodForCharacterFn: () => 5, // well below minor threshold (35)
      });

      expect(result.triggered).toBe(true);
      expect(result.triggerReason).toBe("town_mood");
    } finally {
      world.teardown();
    }
  });

  it("mood 均值正常 + drama 达标 + 无关系信号 → 不触发（回归：无信号时行为不变）", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({});
    try {
      const { maybeDirect } = await import("../server/src/simulation/director.js");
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
        getRelationships: () => [],
        moodForCharacterFn: () => 60, // well above minor threshold
      });

      expect(result.triggered).toBe(false);
    } finally {
      world.teardown();
    }
  });
});

describe("maybeDirect — 既有 drama 低迷路径回归（不因本次扩展而改变）", () => {
  it("drama 低迷 + 无关系/mood 信号 → 仍触发，triggerReason=drama", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({});
    try {
      const { maybeDirect } = await import("../server/src/simulation/director.js");
      const result = await maybeDirect({
        worldManager: world.worldManager,
        characterManager: world.characterManager,
        gameTime: { day: 3, tick: 0 },
        getRelationships: () => [],
        moodForCharacterFn: () => 60,
      });
      expect(result.triggered).toBe(true);
      expect(result.triggerReason).toBe("drama");
    } finally {
      world.teardown();
    }
  });

  it("不传 getRelationships/moodForCharacterFn（缺省走真实读库/mood 计算）→ 干净世界仍按 drama 低迷路径触发，不抛", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({});
    try {
      const { maybeDirect } = await import("../server/src/simulation/director.js");
      const result = await maybeDirect({
        worldManager: world.worldManager,
        characterManager: world.characterManager,
        gameTime: { day: 3, tick: 0 },
      });
      expect(result.triggered).toBe(true);
      expect(result.triggerReason).toBe("drama");
    } finally {
      world.teardown();
    }
  });
});

describe("maybeDirect — 确定性（同一世界状态跑两次，触发决策与选中种子逐字节相同）", () => {
  it("相同关系信号输入 → 两次调用 seedId/triggerReason/description 完全一致", async () => {
    process.env.WX_AGENT_BRAIN = "1";

    const runOnce = async () => {
      const world = await bootstrapOfflineWorld({});
      try {
        const { maybeDirect } = await import("../server/src/simulation/director.js");
        return await maybeDirect({
          worldManager: world.worldManager,
          characterManager: world.characterManager,
          gameTime: { day: 3, tick: 0 },
          getRelationships: () => [relRow("laozhang", "xiaoli", -60)],
        });
      } finally {
        world.teardown();
      }
    };

    const rA = await runOnce();
    const rB = await runOnce();

    expect(rA.seedId).toBe(rB.seedId);
    expect(rA.triggerReason).toBe(rB.triggerReason);
    expect(rA.event?.data.description).toBe(rB.event?.data.description);
  });
});

describe("maybeDirect — LLM 不可用/离线路径仍产出有效台词（确定性兜底）", () => {
  it("关系冲突信号命中 + 无 polishClient（离线）→ 事件描述为模板替换后的确定性文案，非空", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({});
    try {
      const { maybeDirect } = await import("../server/src/simulation/director.js");
      const result = await maybeDirect({
        worldManager: world.worldManager,
        characterManager: world.characterManager,
        gameTime: { day: 3, tick: 0 },
        getRelationships: () => [relRow("laozhang", "xiaoli", -60)],
        // 无 polishClient：走离线模板路径。
      });
      expect(result.triggered).toBe(true);
      expect(typeof result.event?.data.description).toBe("string");
      expect((result.event?.data.description as string).length).toBeGreaterThan(0);
    } finally {
      world.teardown();
    }
  });

  it("polishClient 抛出（LLM 不可用）→ 关系信号路径同样回退模板文案（替换后），仍 triggered", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await bootstrapOfflineWorld({});
    try {
      const { maybeDirect } = await import("../server/src/simulation/director.js");
      const result = await maybeDirect({
        worldManager: world.worldManager,
        characterManager: world.characterManager,
        gameTime: { day: 3, tick: 0 },
        getRelationships: () => [relRow("laozhang", "xiaoli", -60)],
        polishClient: {
          polish: async () => {
            throw new Error("llm unavailable");
          },
        },
      });
      expect(result.triggered).toBe(true);
      expect(result.event?.data.description).toContain("老张");
      expect(result.event?.data.description).toContain("小李");
    } finally {
      world.teardown();
    }
  });
});
