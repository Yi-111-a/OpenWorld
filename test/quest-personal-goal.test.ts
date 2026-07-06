// test/quest-personal-goal.test.ts
// WX-QUEST-REQ-012 — 个人目标专属支线任务：每个有结构化 personalGoal 的 NPC 确定性派生
// 恰一条专属任务（不靠记忆关键词命中），走与其他任务完全相同的接取/完成规则。
//
// NOTE（同 test/quest-chain.test.ts / test/quest-lifecycle.test.ts 的既有踩坑记录）：
// core/quests.ts / store/quest-store.ts 不触碰 config-loader / app-context，可安全静态 import。
// quest-service.ts / app-context.ts 会拉入 config-loader.ts，其 CONFIGS_DIR 是模块加载时基于
// process.cwd() 算出的单例——必须在 bootstrapOfflineWorld 的 chdir 之后动态 import，不能在
// 文件顶层静态 import。

import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { initDatabase, getDb, closeDb } from "../server/src/store/db.js";
import { insertQuestIfAbsent, getQuest, listAllQuests, __resetPrerequisiteColumnCacheForTests, __resetAvailabilityColumnCacheForTests } from "../server/src/store/quest-store.js";
import { derivePersonalGoalQuest } from "../server/src/core/quests.js";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";

describe("WX-QUEST-REQ-012 — derivePersonalGoalQuest（纯函数）", () => {
  it("WX-QUEST-AC-012a：有 personalGoal 的 NPC → 产出预期形状的 QuestDraft", () => {
    const npc = {
      id: "laozhang",
      name: "老张",
      personalGoal: { text: "找回一枚遗失多年的玉佩", type: "fetch" as const, itemName: "玉佩" },
    };
    const draft = derivePersonalGoalQuest(npc);
    expect(draft).not.toBeNull();
    expect(draft!.id).toBe("personalquest_laozhang");
    expect(draft!.giverId).toBe("laozhang");
    expect(draft!.type).toBe("fetch");
    expect(draft!.itemName).toBe("玉佩");
    expect(draft!.targetId).toBeUndefined();
    expect(draft!.rewardGold).toBeGreaterThan(0);
    expect(draft!.prerequisiteQuestId).toBeNull();
    expect(draft!.memorySourceId).toBe("");
    expect(draft!.description).toContain("找回一枚遗失多年的玉佩");
  });

  it("deliver/talk 类型的 personalGoal → itemName/targetId 原样透传", () => {
    const deliverDraft = derivePersonalGoalQuest({
      id: "npc_a",
      name: "甲",
      personalGoal: { text: "把家书送到远方的女儿手上", type: "deliver", itemName: "家书", targetId: "npc_b" },
    });
    expect(deliverDraft!.type).toBe("deliver");
    expect(deliverDraft!.itemName).toBe("家书");
    expect(deliverDraft!.targetId).toBe("npc_b");

    const talkDraft = derivePersonalGoalQuest({
      id: "npc_c",
      name: "丙",
      personalGoal: { text: "想找老友问候一声", type: "talk", targetId: "npc_d" },
    });
    expect(talkDraft!.type).toBe("talk");
    expect(talkDraft!.targetId).toBe("npc_d");
  });

  it("WX-QUEST-AC-012b：无 personalGoal（undefined）→ 返回 null", () => {
    expect(derivePersonalGoalQuest({ id: "npc_x", name: "无目标者" })).toBeNull();
  });

  it("无 personalGoal（显式 null）→ 返回 null", () => {
    expect(derivePersonalGoalQuest({ id: "npc_y", name: "无目标者2", personalGoal: null })).toBeNull();
  });

  it("id 稳定：同一 NPC 多次调用产出相同 id（重启重新派生不会产生新 id）", () => {
    const npc = { id: "laozhang", name: "老张", personalGoal: { text: "同一个心愿", type: "fetch" as const, itemName: "玉佩" } };
    const d1 = derivePersonalGoalQuest(npc);
    const d2 = derivePersonalGoalQuest(npc);
    expect(d1!.id).toBe(d2!.id);
    expect(d1!.id).toBe("personalquest_laozhang");
  });

  it("不同 NPC 产出不同 id，且与 quest_<hash>/mainquest_* id 空间不冲突", () => {
    const d1 = derivePersonalGoalQuest({ id: "npc_1", personalGoal: { text: "t1", type: "fetch", itemName: "x" } });
    const d2 = derivePersonalGoalQuest({ id: "npc_2", personalGoal: { text: "t2", type: "fetch", itemName: "y" } });
    expect(d1!.id).not.toBe(d2!.id);
    expect(d1!.id.startsWith("personalquest_")).toBe(true);
    expect(d1!.id.startsWith("quest_")).toBe(false);
    expect(d1!.id.startsWith("mainquest_")).toBe(false);
  });
});

describe("WX-QUEST-REQ-012 — seedPersonalGoalQuests（store 级，纯函数级下的写库）", () => {
  beforeAll(() => initDatabase(":memory:"));
  afterAll(() => closeDb());
  beforeEach(() => {
    getDb().exec("DELETE FROM quests; DELETE FROM quest_progress;");
    __resetAvailabilityColumnCacheForTests();
    __resetPrerequisiteColumnCacheForTests();
  });

  it("每个有 personalGoal 的 NPC 恰好一条，无 personalGoal 的 NPC 零条", async () => {
    const { seedPersonalGoalQuests } = await import("../server/src/services/quest-seed.js");
    const npcs = [
      { id: "npc_with_goal", name: "有目标者", personalGoal: { text: "想找回玉佩", type: "fetch" as const, itemName: "玉佩" } },
      { id: "npc_without_goal", name: "无目标者" },
      { id: "npc_null_goal", name: "无目标者2", personalGoal: null },
    ];
    const n = seedPersonalGoalQuests(npcs, { day: 1, tick: 0 });
    expect(n).toBe(1);
    expect(getQuest("personalquest_npc_with_goal")).toBeTruthy();
    expect(getQuest("personalquest_npc_without_goal")).toBeNull();
    expect(getQuest("personalquest_npc_null_goal")).toBeNull();
    expect(listAllQuests()).toHaveLength(1);
  });

  it("幂等：调用两次不产生重复行；id 跨次调用稳定", async () => {
    const { seedPersonalGoalQuests } = await import("../server/src/services/quest-seed.js");
    const npcs = [{ id: "npc_a", name: "甲", personalGoal: { text: "心愿", type: "fetch" as const, itemName: "物件" } }];
    seedPersonalGoalQuests(npcs, { day: 1, tick: 0 });
    const before = listAllQuests().length;
    // 模拟重启：再次以（可能不同的）gameTime 播种同一批 NPC。
    const n2 = seedPersonalGoalQuests(npcs, { day: 5, tick: 3 });
    expect(n2).toBe(1); // 逐条仍调用 insertQuestIfAbsent，但 INSERT OR IGNORE 不产生新行
    expect(listAllQuests().length).toBe(before);
    expect(getQuest("personalquest_npc_a")?.createdDay).toBe(1); // 未被第二次调用覆盖
  });
});

describe("WX-QUEST-REQ-012 — 端到端：与既有接取/完成规则零特殊豁免", () => {
  it("WX-QUEST-AC-012c：个人支线任务走 acceptQuest/completeQuest 与其他任务完全相同的规则", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const questSeedUrl = new URL("../server/src/services/quest-seed.js", import.meta.url).href;
      const questServiceUrl = new URL("../server/src/services/quest-service.js", import.meta.url).href;
      const questStoreUrl = new URL("../server/src/store/quest-store.js", import.meta.url).href;
      const appContextUrl = new URL("../server/src/services/app-context.js", import.meta.url).href;
      const eventStoreUrl = new URL("../server/src/store/event-store.js", import.meta.url).href;

      const { seedPersonalGoalQuests } = await import(questSeedUrl);
      const { acceptQuest, completeQuest, listVisibleQuests } = await import(questServiceUrl);
      const questStore = await import(questStoreUrl);
      const { appContext } = await import(appContextUrl);
      const eventStore = await import(eventStoreUrl);

      appContext.worldManager = world.worldManager;
      appContext.characterManager = world.characterManager;

      const GIVER = "laozhang";
      const RECEIVER = "xiaoli";

      // 两角色须同图才能让 offered 任务可见/可接（既有约束，不做特殊豁免）。
      world.modules.db
        .getDb()
        .prepare(`UPDATE character_states SET map_id = 'shared_map' WHERE character_id IN (?, ?)`)
        .run(GIVER, RECEIVER);

      const npcs = [
        { id: GIVER, name: "老张", personalGoal: { text: "想再和小李叙叙旧", type: "talk" as const, targetId: RECEIVER } },
        { id: RECEIVER, name: "小李" },
      ];
      const seeded = seedPersonalGoalQuests(npcs, world.worldManager.getCurrentTime());
      expect(seeded).toBe(1);

      const questId = "personalquest_" + GIVER;
      expect(questStore.getQuest(questId)).toBeTruthy();
      expect(questStore.getQuest(questId)?.prerequisiteQuestId).toBeNull();

      // 出现在受访者的可见任务列表中（与其它任务同一路径，非特殊分支）。
      const visible = listVisibleQuests(RECEIVER);
      expect(visible.find((q: { id: string }) => q.id === questId)).toBeTruthy();

      // 走既有 acceptQuest 规则接取。
      const accept = acceptQuest(RECEIVER, questId);
      expect(accept.ok).toBe(true);
      expect(questStore.getProgress(questId, RECEIVER)?.status).toBe("accepted");

      // talk 类型完成条件：须与 targetId 对话过——构造一条对话事件满足既有规则（无特殊豁免）。
      const time = world.worldManager.getCurrentTime();
      eventStore.appendEvent({
        id: "dlg_personal_goal_1",
        gameDay: time.day,
        gameTick: time.tick,
        type: "dialogue",
        actorId: RECEIVER,
        targetId: GIVER,
        location: "main_area",
        data: { participants: [RECEIVER, GIVER] },
        tags: ["dialogue"],
      });

      const complete = completeQuest(RECEIVER, questId);
      expect(complete.ok).toBe(true);
      expect(questStore.getProgress(questId, RECEIVER)?.status).toBe("completed");
    } finally {
      world.teardown();
    }
  });

  it("WX-QUEST-AC-012b：无 personalGoal 的世界（baseline-world 原样）→ seedPersonalGoalQuests 零播种，零行为变化", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const questSeedUrl = new URL("../server/src/services/quest-seed.js", import.meta.url).href;
      const questStoreUrl = new URL("../server/src/store/quest-store.js", import.meta.url).href;
      const { seedPersonalGoalQuests } = await import(questSeedUrl);
      const questStore = await import(questStoreUrl);

      const before = questStore.listAllQuests().length;
      // baseline-world 的角色档案（laozhang/xiaoli 等）均无 personalGoal 字段。
      const profiles = world.characterManager.getAllProfiles();
      expect(profiles.every((p: { personalGoal?: unknown }) => !p.personalGoal)).toBe(true);

      const seeded = seedPersonalGoalQuests(profiles, world.worldManager.getCurrentTime());
      expect(seeded).toBe(0);
      expect(questStore.listAllQuests().length).toBe(before);
    } finally {
      world.teardown();
    }
  });

  it("重启（同一世界二次加载）不重复插入个人支线任务，已有 quest_progress 不受影响", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const questSeedUrl = new URL("../server/src/services/quest-seed.js", import.meta.url).href;
      const questStoreUrl = new URL("../server/src/store/quest-store.js", import.meta.url).href;
      const { seedPersonalGoalQuests } = await import(questSeedUrl);
      const questStore = await import(questStoreUrl);

      const npcs = [
        { id: "laozhang", name: "老张", personalGoal: { text: "想采买一件玉佩", type: "fetch" as const, itemName: "玉佩" } },
      ];

      // 第一次"启动"：播种 + 接取 + 完成。
      seedPersonalGoalQuests(npcs, world.worldManager.getCurrentTime());
      questStore.markAccepted("personalquest_laozhang", "xiaoli", 1, 0);
      questStore.markCompleted("personalquest_laozhang", "xiaoli", 1, 1);

      const countAfterFirstBoot = questStore.listAllQuests().length;

      // 第二次"启动"（模拟重启）：同一批 NPC 再次播种。
      const seededAgain = seedPersonalGoalQuests(npcs, world.worldManager.getCurrentTime());
      expect(seededAgain).toBe(1); // 仍逐条调用 insertQuestIfAbsent，INSERT OR IGNORE 不产生新行
      expect(questStore.listAllQuests().length).toBe(countAfterFirstBoot);

      const progress = questStore.getProgress("personalquest_laozhang", "xiaoli");
      expect(progress?.status).toBe("completed");
      expect(progress?.completedDay).toBe(1);
    } finally {
      world.teardown();
    }
  });
});
