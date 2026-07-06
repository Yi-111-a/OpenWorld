// test/mental-break.test.ts
// WX-MOOD-REQ-002（spec/031 §4，重度阈值）/ WX-MOOD-AC-002e —— maybeTriggerMentalBreak():
// mood < extreme 阈值 → 写入一条 mental_break_triggered 事件 + 一条记忆；冷却期内不重复触发。
//
// Mirrors test/director-trigger.test.ts's harness usage (bootstrapOfflineWorld), since
// mental-break.ts mirrors director.ts's "call the same underlying primitives directly, no HTTP"
// event-injection pattern.

import { describe, it, expect } from "vitest";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";

describe("maybeTriggerMentalBreak — WX-MOOD-AC-002e", () => {
  it("mood < extreme 阈值 → 触发，写入 mental_break_triggered 事件 + 一条记忆", async () => {
    const world = await bootstrapOfflineWorld({});
    try {
      const { maybeTriggerMentalBreak } = await import("../server/src/simulation/mental-break.js");
      const profiles = world.characterManager.getAllProfiles();
      const target = profiles[0];
      const gameTime = { day: 5, tick: 0 };

      const result = maybeTriggerMentalBreak({
        worldManager: world.worldManager,
        characterManager: world.characterManager,
        characterId: target.id,
        mood: 2, // < extreme(5)
        extremeThreshold: 5,
        gameTime,
        location: "global",
      });

      expect(result.triggered).toBe(true);
      expect(result.event?.type).toBe("mental_break_triggered");
      expect(result.event?.actorId).toBe(target.id);

      // The persisted event should be readable back from the event store.
      const rows = world.modules.db
        .getDb()
        .prepare(`SELECT type, actor_id FROM events WHERE type='mental_break_triggered'`)
        .all() as { type: string; actor_id: string }[];
      expect(rows.length).toBe(1);
      expect(rows[0].actor_id).toBe(target.id);

      // A memory recording the public outburst should be written for the character.
      const mems = world.characterManager.memoryManager.getRecentMemories(target.id, 50);
      expect(mems.some((m: { tags: string[] }) => m.tags.includes("mental_break"))).toBe(true);
    } finally {
      world.teardown();
    }
  });

  it("mood >= extreme 阈值 → 不触发", async () => {
    const world = await bootstrapOfflineWorld({});
    try {
      const { maybeTriggerMentalBreak } = await import("../server/src/simulation/mental-break.js");
      const target = world.characterManager.getAllProfiles()[0];

      const result = maybeTriggerMentalBreak({
        worldManager: world.worldManager,
        characterManager: world.characterManager,
        characterId: target.id,
        mood: 50, // well above extreme(5)
        extremeThreshold: 5,
        gameTime: { day: 5, tick: 0 },
        location: "global",
      });

      expect(result.triggered).toBe(false);
      expect(result.event).toBeUndefined();
    } finally {
      world.teardown();
    }
  });

  it("同一角色冷却期内（MENTAL_BREAK_COOLDOWN_DAYS）不重复触发", async () => {
    const world = await bootstrapOfflineWorld({});
    try {
      const { maybeTriggerMentalBreak, MENTAL_BREAK_COOLDOWN_DAYS } = await import(
        "../server/src/simulation/mental-break.js"
      );
      const target = world.characterManager.getAllProfiles()[0];

      const first = maybeTriggerMentalBreak({
        worldManager: world.worldManager,
        characterManager: world.characterManager,
        characterId: target.id,
        mood: 1,
        extremeThreshold: 5,
        gameTime: { day: 5, tick: 0 },
        location: "global",
      });
      expect(first.triggered).toBe(true);

      // A day well within the cooldown window: still blocked.
      const second = maybeTriggerMentalBreak({
        worldManager: world.worldManager,
        characterManager: world.characterManager,
        characterId: target.id,
        mood: 1,
        extremeThreshold: 5,
        gameTime: { day: 5 + MENTAL_BREAK_COOLDOWN_DAYS - 1, tick: 0 },
        location: "global",
      });
      expect(second.triggered).toBe(false);

      // Exactly at the cooldown boundary (day + COOLDOWN): eligible again.
      const third = maybeTriggerMentalBreak({
        worldManager: world.worldManager,
        characterManager: world.characterManager,
        characterId: target.id,
        mood: 1,
        extremeThreshold: 5,
        gameTime: { day: 5 + MENTAL_BREAK_COOLDOWN_DAYS, tick: 0 },
        location: "global",
      });
      expect(third.triggered).toBe(true);

      const rows = world.modules.db
        .getDb()
        .prepare(`SELECT type FROM events WHERE type='mental_break_triggered'`)
        .all() as { type: string }[];
      // Only 2 triggers total (first + third), the cooling-down "second" produced no event.
      expect(rows.length).toBe(2);
    } finally {
      world.teardown();
    }
  });

  it("冷却是按角色独立记账的——角色 A 冷却中不影响角色 B 触发", async () => {
    const world = await bootstrapOfflineWorld({});
    try {
      const { maybeTriggerMentalBreak } = await import("../server/src/simulation/mental-break.js");
      const profiles = world.characterManager.getAllProfiles();
      expect(profiles.length).toBeGreaterThanOrEqual(2);
      const [a, b] = profiles;

      const rA = maybeTriggerMentalBreak({
        worldManager: world.worldManager,
        characterManager: world.characterManager,
        characterId: a.id,
        mood: 1,
        extremeThreshold: 5,
        gameTime: { day: 5, tick: 0 },
        location: "global",
      });
      expect(rA.triggered).toBe(true);

      // b has never triggered before → unaffected by a's cooldown.
      const rB = maybeTriggerMentalBreak({
        worldManager: world.worldManager,
        characterManager: world.characterManager,
        characterId: b.id,
        mood: 1,
        extremeThreshold: 5,
        gameTime: { day: 5, tick: 0 },
        location: "global",
      });
      expect(rB.triggered).toBe(true);
    } finally {
      world.teardown();
    }
  });

  it("从不抛错——异常输入（未知角色 id）优雅降级为不触发", async () => {
    const world = await bootstrapOfflineWorld({});
    try {
      const { maybeTriggerMentalBreak } = await import("../server/src/simulation/mental-break.js");
      const result = maybeTriggerMentalBreak({
        worldManager: world.worldManager,
        characterManager: world.characterManager,
        characterId: "ghost_character_does_not_exist",
        mood: 0,
        extremeThreshold: 5,
        gameTime: { day: 5, tick: 0 },
        location: "global",
      });
      expect(result.triggered).toBe(false);
    } finally {
      world.teardown();
    }
  });
});
