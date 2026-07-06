// test/quest-single-map.test.ts
// 回归：单图世界（`character_states.map_id` 恒为 null——本项目绝大多数世界，含 npm run create
// 默认生成的世界）里，`quest-service.ts` 的 `sameMap`/`listVisibleQuests` 与 `quest-ai.ts` 的
// 候选池过滤，此前都把"两边 mapId 都是 null"误判为"跨图"，导致任务系统在单图世界里全程不可用
// （接取报 cross_map、任务永不可见、AI 永远接不到任务）——真机复现：新造的单图悬疑世界一条主线
// 任务都接不了。修复：单图世界的 null===null 视为"同图"。
//
// NOTE（同 test/quest-lifecycle.test.ts 的既有踩坑记录）：quest-service.ts 经 app-context.ts 会
// 拉入 config-loader.ts，必须在 bootstrapOfflineWorld 的 chdir 之后动态 import，不能静态顶层导入。

import { describe, it, expect } from "vitest";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";

describe("WX-QUEST-REQ-003/004 回归 — 单图世界（mapId 恒为 null）任务可见/可接/可完成", () => {
  const GIVER = "laozhang";
  const RECEIVER = "xiaoli";

  it("baseline-world 是单图世界（两个角色 mapId 均为 null）——前置断言，确认场景符合预期", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const giverState = world.characterManager.getState(GIVER);
      const receiverState = world.characterManager.getState(RECEIVER);
      expect(giverState.mapId ?? null).toBeNull();
      expect(receiverState.mapId ?? null).toBeNull();
    } finally {
      world.teardown();
    }
  });

  it("offered 任务在单图世界里对其他角色可见，且可以正常接取/完成（此前会被误判为跨图）", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const questStore = await import("../server/src/store/quest-store.js");
      const appContextUrl = new URL("../server/src/services/app-context.js", import.meta.url).href;
      const questServiceUrl = new URL("../server/src/services/quest-service.js", import.meta.url).href;
      const { appContext } = await import(appContextUrl);
      const { listVisibleQuests, acceptQuest, completeQuest } = await import(questServiceUrl);
      appContext.worldManager = world.worldManager;
      appContext.characterManager = world.characterManager;

      questStore.insertQuestIfAbsent({
        id: "quest_single_map_talk",
        giverId: GIVER,
        type: "talk",
        itemName: undefined,
        targetId: RECEIVER,
        title: "捎句话",
        description: "帮我给隔壁带句话。",
        rewardGold: 15,
        rewardItems: undefined,
        memorySourceId: "m_single_map",
        createdDay: 1,
        createdTick: 0,
      });

      // 修复前：这里恒为空数组（giverMap/myMap 都是 null 被判定为"不可见"）。
      const visibleBefore = listVisibleQuests(RECEIVER);
      expect(visibleBefore.find((q: { id: string }) => q.id === "quest_single_map_talk")).toBeTruthy();

      // 修复前：这里恒返回 { ok:false, code:"cross_map" }。
      const acceptResult = acceptQuest(RECEIVER, "quest_single_map_talk");
      expect(acceptResult.ok).toBe(true);
      expect(questStore.getProgress("quest_single_map_talk", RECEIVER)?.status).toBe("accepted");

      // talk 类型完成条件：与 targetId 对话过。直接插入一条 dialogue 事件模拟已对话。
      const eventStore = await import("../server/src/store/event-store.js");
      const { generateId } = await import("../server/src/utils/id-generator.js");
      const time = world.worldManager.getCurrentTime();
      eventStore.appendEvent({
        id: generateId(),
        gameDay: time.day,
        gameTick: time.tick,
        type: "dialogue",
        actorId: RECEIVER,
        targetId: GIVER,
        location: "main_area",
        data: { participants: [RECEIVER, GIVER] },
        tags: ["dialogue"],
      });

      const completeResult = completeQuest(RECEIVER, "quest_single_map_talk");
      expect(completeResult.ok).toBe(true);
      expect(questStore.getProgress("quest_single_map_talk", RECEIVER)?.status).toBe("completed");
    } finally {
      world.teardown();
    }
  });

  it("stepAiQuests 的候选池在单图世界里包含同图（null===null）offered 任务（此前恒排除）", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const questStore = await import("../server/src/store/quest-store.js");
      const appContextUrl = new URL("../server/src/services/app-context.js", import.meta.url).href;
      const questAiUrl = new URL("../server/src/services/quest-ai.js", import.meta.url).href;
      const { appContext } = await import(appContextUrl);
      const { stepAiQuests } = await import(questAiUrl);
      appContext.worldManager = world.worldManager;
      appContext.characterManager = world.characterManager;

      questStore.insertQuestIfAbsent({
        id: "quest_single_map_ai",
        giverId: GIVER,
        type: "fetch",
        itemName: "药材",
        targetId: undefined,
        title: "找点药材",
        description: "帮我找点治病的药材。",
        rewardGold: 12,
        rewardItems: undefined,
        memorySourceId: "m_single_map_ai",
        createdDay: 1,
        createdTick: 0,
      });

      const result = stepAiQuests([RECEIVER]);
      expect(result.accepted).toContain("quest_single_map_ai");
      expect(questStore.getProgress("quest_single_map_ai", RECEIVER)?.status).toBe("accepted");
    } finally {
      world.teardown();
    }
  });
});
