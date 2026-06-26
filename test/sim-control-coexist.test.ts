import { describe, it, expect } from "vitest";
import { bootstrapOfflineWorld, normalizeEvent } from "./helpers/world-harness.js";

// WX-MOVE-REQ-003 / WX-MOVE-REQ-005 / WX-MOVE-TEST-003
// AC-003：接管角色 X 后跑 tick —— X 不出现在 intent/action 集合、其 location/position 不被改动；
//         同时至少一个其他角色产生 AI 动作（边控边模拟）。
// AC-005：release 后 X 重新进入决策，且起始坐标==P（不瞬移回 spawn）。

const CONTROLLED = "laozhang";
const OTHER = "xiaoli";
const ACTION_EVENT_TYPES = new Set(["action_start", "movement", "dialogue"]);

function actionActorIds(events: any[]): string[] {
  return events
    .map(normalizeEvent)
    .filter((e) => ACTION_EVENT_TYPES.has(e.type))
    .map((e) => e.actorId)
    .filter((id): id is string => typeof id === "string");
}

describe("边控边模拟：被控角色排除出 AI、其余照常", () => {
  it("控制 laozhang 后：它不产生 AI 动作、位置不变；xiaoli 照常活动；release 后 laozhang 恢复 AI", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { controlManager, charStore } = world.modules;

      // 给被控角色一个已知权威像素坐标 P。
      const P = { x: 400, y: 300 };
      charStore.setCharacterPosition(CONTROLLED, P.x, P.y);

      // 接管 laozhang。
      controlManager.controlCharacter(world.characterManager, CONTROLLED);
      const locBefore = world.characterManager.getState(CONTROLLED).location;

      // --- 受控期间跑一个 tick ---
      const controlledTick = await world.engine.simulateTick();
      const actorsDuringControl = actionActorIds(controlledTick);

      // X 不在 action 集合中。
      expect(actorsDuringControl).not.toContain(CONTROLLED);
      // 至少一个其他角色照常活动（offline 决策为 idle → action_start）。
      expect(actorsDuringControl).toContain(OTHER);
      // X 的权威 location / position 未被 tick 改动。
      expect(world.characterManager.getState(CONTROLLED).location).toBe(locBefore);
      expect(charStore.getCharacterPosition(CONTROLLED)).toEqual(P);

      // --- release 后再跑一个 tick ---
      controlManager.releaseCharacter(world.characterManager, CONTROLLED);
      const afterReleaseTick = await world.engine.simulateTick();
      const actorsAfterRelease = actionActorIds(afterReleaseTick);

      // X 重新进入 AI 决策（产生动作）。
      expect(actorsAfterRelease).toContain(CONTROLLED);
      // 坐标仍为 P（未瞬移回 spawn）。
      expect(charStore.getCharacterPosition(CONTROLLED)).toEqual(P);
    } finally {
      world.teardown();
    }
  });
});
