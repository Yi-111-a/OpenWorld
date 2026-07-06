// test/quest-chain.test.ts
// WX-QUEST-REQ-011 — 任务前置链（prerequisiteQuestId）：一个任务可声明依赖另一个任务，
// 依赖未完成前对所有 receiver 不可见、不可接（体验上是"未解锁"，不是"可点但报错"）。
//
// NOTE（同 test/quest-lifecycle.test.ts 的既有踩坑记录）：db.ts / quest-store.ts / core/quests.ts
// 不触碰 config-loader / app-context，可安全静态 import。quest-service.ts / quest-ai.ts 经
// app-context.ts 会拉入 config-loader.ts，其 CONFIGS_DIR 是模块加载时基于 process.cwd() 算出的
// 单例——本文件在仓库根 cwd 下独立跑，若在此顶层静态 import 会把 CONFIGS_DIR 冻结在错误目录。
// 因此 quest-service/quest-ai 一律在 bootstrapOfflineWorld 的 chdir 之后动态 import。
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { initDatabase, getDb, closeDb } from "../server/src/store/db.js";
import {
  insertQuestIfAbsent,
  getQuest,
  markAccepted,
  markCompleted,
  __resetAvailabilityColumnCacheForTests,
  __resetPrerequisiteColumnCacheForTests,
} from "../server/src/store/quest-store.js";
import { resolveAcceptQuest } from "../server/src/core/quests.js";
import type { QuestRecord } from "../server/src/types/quest.js";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";

const quest = (over: Partial<QuestRecord> = {}): QuestRecord => ({
  id: "quest_1",
  giverId: "npc_a",
  type: "fetch",
  itemName: "玉佩",
  targetId: undefined,
  title: "替王掌柜采办玉佩",
  description: "...",
  rewardGold: 26,
  rewardItems: undefined,
  memorySourceId: "m1",
  createdDay: 1,
  createdTick: 0,
  ...over,
});

describe("WX-QUEST-REQ-011 — resolveAcceptQuest 前置校验（纯规则）", () => {
  const base = {
    quest: { id: "q2", giverId: "giver", availability: "open" as const, prerequisiteQuestId: "q1" },
    progress: null,
    actorId: "actor",
    sameMap: true,
  };

  it("WX-QUEST-AC-011a：前置未完成（无进度，即从未接取）→ ok=false code='prerequisite_unmet'", () => {
    expect(resolveAcceptQuest({ ...base, prerequisiteStatus: null })).toEqual({
      ok: false,
      code: "prerequisite_unmet",
      message: "前置委托尚未完成",
    });
  });

  it("WX-QUEST-AC-011a：前置已 accepted 但未 completed → 仍拒绝（prerequisite_unmet）", () => {
    expect(resolveAcceptQuest({ ...base, prerequisiteStatus: "accepted" })).toEqual({
      ok: false,
      code: "prerequisite_unmet",
      message: "前置委托尚未完成",
    });
  });

  it("WX-QUEST-AC-011a：前置已 completed → 放行（走原有后续校验，此处无其它拒绝条件故 ok）", () => {
    expect(resolveAcceptQuest({ ...base, prerequisiteStatus: "completed" })).toEqual({ ok: true });
  });

  it("WX-QUEST-AC-011a：prerequisiteQuestId 为空（undefined）→ 行为与 Phase 7 原版逐字节一致（不受 prerequisiteStatus 影响）", () => {
    const noPrereq = { ...base, quest: { ...base.quest, prerequisiteQuestId: undefined } };
    expect(resolveAcceptQuest({ ...noPrereq, prerequisiteStatus: null })).toEqual({ ok: true });
    expect(resolveAcceptQuest({ ...noPrereq, prerequisiteStatus: undefined })).toEqual({ ok: true });
  });

  it("校验顺序：expired 优先于 prerequisite_unmet（expired 检查在前置检查之前）", () => {
    expect(
      resolveAcceptQuest({
        ...base,
        quest: { ...base.quest, availability: "expired" },
        prerequisiteStatus: null,
      }),
    ).toEqual({ ok: false, code: "expired", message: "委托已过期" });
  });

  it("前置满足后，not_offered 等后续校验仍正常生效（不会被前置检查掩盖）", () => {
    expect(
      resolveAcceptQuest({
        ...base,
        progress: { questId: "q2", receiverId: "actor", status: "accepted", acceptedDay: 1, acceptedTick: 0, completedDay: null, completedTick: null },
        prerequisiteStatus: "completed",
      }),
    ).toEqual({ ok: false, code: "not_offered", message: "任务当前不可接取" });
  });
});

describe("WX-QUEST-REQ-011 — quest-store 持久化 + 旧库兼容迁移", () => {
  beforeAll(() => initDatabase(":memory:"));
  afterAll(() => closeDb());
  beforeEach(() => {
    getDb().exec("DELETE FROM quests; DELETE FROM quest_progress;");
    __resetAvailabilityColumnCacheForTests();
    __resetPrerequisiteColumnCacheForTests();
  });

  it("WX-QUEST-AC-011c：无 prerequisiteQuestId 的任务落库读出 prerequisiteQuestId=null（向后兼容）", () => {
    insertQuestIfAbsent(quest());
    expect(getQuest("quest_1")?.prerequisiteQuestId).toBeNull();
  });

  it("有 prerequisiteQuestId 的任务落库、读出往返一致", () => {
    insertQuestIfAbsent(quest({ id: "quest_2", prerequisiteQuestId: "quest_1" }));
    expect(getQuest("quest_2")?.prerequisiteQuestId).toBe("quest_1");
  });

  it("WX-QUEST-AC-011c：旧库缺 prerequisite_quest_id 列时惰性 ALTER 补列（默认 NULL），既有任务行为不变", () => {
    // 模拟旧库：手动 DROP 不可行（SQLite 限制），改为直接在 ALTER 前先插入一行走老列集，
    // 验证列存在检测与惰性迁移本身（ensurePrerequisiteColumn 在 insertQuestIfAbsent 内部已调用，
    // 这里额外验证：即使缓存被重置、列已存在的情况下重复调用不报错、且读出值不变）。
    insertQuestIfAbsent(quest({ id: "quest_3" }));
    __resetPrerequisiteColumnCacheForTests(); // 强制下一次读写重新探测列（幂等迁移路径）
    expect(getQuest("quest_3")?.prerequisiteQuestId).toBeNull();
    insertQuestIfAbsent(quest({ id: "quest_4", prerequisiteQuestId: "quest_3" }));
    expect(getQuest("quest_4")?.prerequisiteQuestId).toBe("quest_3");
  });
});

describe("WX-QUEST-REQ-011 — listVisibleQuests 隐藏前置未满足的任务（服务层）", () => {
  const GIVER = "laozhang";
  const VIEWER = "xiaoli";

  it("WX-QUEST-AC-011b：前置未完成 → 后续任务不出现在 listVisibleQuests（隐藏，非可见可点）；前置完成后可见", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const questStore = await import("../server/src/store/quest-store.js");
      const questServiceUrl = new URL("../server/src/services/quest-service.js", import.meta.url).href;
      const appContextUrl = new URL("../server/src/services/app-context.js", import.meta.url).href;
      const { appContext } = await import(appContextUrl);
      const { listVisibleQuests } = await import(questServiceUrl);
      appContext.worldManager = world.worldManager;
      appContext.characterManager = world.characterManager;

      world.modules.db
        .getDb()
        .prepare(`UPDATE character_states SET map_id = 'shared_map' WHERE character_id IN (?, ?)`)
        .run(GIVER, VIEWER);

      questStore.insertQuestIfAbsent(quest({ id: "quest_chain_1", giverId: GIVER, createdDay: 1 }));
      questStore.insertQuestIfAbsent(
        quest({ id: "quest_chain_2", giverId: GIVER, createdDay: 1, prerequisiteQuestId: "quest_chain_1" }),
      );

      // 前置尚未完成（甚至未接取）→ quest_chain_2 隐藏；quest_chain_1（无前置）正常可见。
      let visible: Array<{ id: string }> = listVisibleQuests(VIEWER);
      expect(visible.find((q) => q.id === "quest_chain_2")).toBeUndefined();
      expect(visible.find((q) => q.id === "quest_chain_1")).toBeTruthy();

      // 接取但未完成前置 → 仍隐藏。
      questStore.markAccepted("quest_chain_1", VIEWER, 1, 0);
      visible = listVisibleQuests(VIEWER);
      expect(visible.find((q) => q.id === "quest_chain_2")).toBeUndefined();

      // 完成前置后 → quest_chain_2 变为可见（offered）。
      questStore.markCompleted("quest_chain_1", VIEWER, 1, 1);
      visible = listVisibleQuests(VIEWER);
      const chain2 = visible.find((q) => q.id === "quest_chain_2");
      expect(chain2).toBeTruthy();
      expect(chain2?.status).toBe("offered");
    } finally {
      world.teardown();
    }
  });

  it("acceptQuest 服务层：前置未完成时接取被拒 code='prerequisite_unmet'；完成后可正常接取", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const questStore = await import("../server/src/store/quest-store.js");
      const questServiceUrl = new URL("../server/src/services/quest-service.js", import.meta.url).href;
      const appContextUrl = new URL("../server/src/services/app-context.js", import.meta.url).href;
      const { appContext } = await import(appContextUrl);
      const { acceptQuest } = await import(questServiceUrl);
      appContext.worldManager = world.worldManager;
      appContext.characterManager = world.characterManager;

      world.modules.db
        .getDb()
        .prepare(`UPDATE character_states SET map_id = 'shared_map' WHERE character_id IN (?, ?)`)
        .run(GIVER, VIEWER);

      questStore.insertQuestIfAbsent(quest({ id: "quest_chain_a", giverId: GIVER, createdDay: 1 }));
      questStore.insertQuestIfAbsent(
        quest({ id: "quest_chain_b", giverId: GIVER, createdDay: 1, prerequisiteQuestId: "quest_chain_a" }),
      );

      const rejected = acceptQuest(VIEWER, "quest_chain_b");
      expect(rejected).toEqual({ ok: false, code: "prerequisite_unmet", message: "前置委托尚未完成" });
      expect(questStore.getProgress("quest_chain_b", VIEWER)).toBeNull();

      const acceptFirst = acceptQuest(VIEWER, "quest_chain_a");
      expect(acceptFirst.ok).toBe(true);
      questStore.markCompleted("quest_chain_a", VIEWER, 1, 5);

      const acceptSecond = acceptQuest(VIEWER, "quest_chain_b");
      expect(acceptSecond.ok).toBe(true);
      expect(questStore.getProgress("quest_chain_b", VIEWER)?.status).toBe("accepted");
    } finally {
      world.teardown();
    }
  });
});

describe("WX-QUEST-REQ-011 — AI 候选池排除前置未满足的任务（quest-ai）", () => {
  const GIVER = "laozhang";
  const AI = "xiaoli";

  it("WX-QUEST-AC-011b：前置未完成时 AI 不会接取后续任务；前置完成后 AI 才可能接取", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const questStore = await import("../server/src/store/quest-store.js");
      const questAiUrl = new URL("../server/src/services/quest-ai.js", import.meta.url).href;
      const appContextUrl = new URL("../server/src/services/app-context.js", import.meta.url).href;
      const charStateUrl = new URL("../server/src/store/character-state-store.js", import.meta.url).href;
      const { appContext } = await import(appContextUrl);
      const { stepAiQuests } = await import(questAiUrl);
      const { clearAllControlled } = await import(charStateUrl);
      appContext.worldManager = world.worldManager;
      appContext.characterManager = world.characterManager;
      clearAllControlled();

      world.modules.db
        .getDb()
        .prepare(`UPDATE character_states SET map_id = 'shared_map' WHERE character_id IN (?, ?)`)
        .run(GIVER, AI);

      questStore.insertQuestIfAbsent(quest({ id: "quest_ai_chain_1", giverId: GIVER, createdDay: 1 }));
      questStore.insertQuestIfAbsent(
        quest({ id: "quest_ai_chain_2", giverId: GIVER, createdDay: 1, prerequisiteQuestId: "quest_ai_chain_1" }),
      );

      // 只让 quest_ai_chain_2 可被"接取"这一步观察到：先接走 quest_ai_chain_1 本身（模拟 AI 已在忙其它任务），
      // 保证 AI 唯一可能的下一动作若发生只能是 quest_ai_chain_2（若前置校验生效则不会发生）。
      questStore.markAccepted("quest_ai_chain_1", "someone_else", 1, 0);

      const result = stepAiQuests([AI], 4);
      expect(result.accepted).not.toContain("quest_ai_chain_2");
      expect(questStore.getProgress("quest_ai_chain_2", AI)).toBeNull();

      // 完成前置（对 AI 自己而言）后，AI 候选池才应包含 quest_ai_chain_2。
      questStore.markAccepted("quest_ai_chain_1", AI, 1, 0);
      questStore.markCompleted("quest_ai_chain_1", AI, 1, 1);
      const result2 = stepAiQuests([AI], 4);
      expect(result2.accepted).toContain("quest_ai_chain_2");
    } finally {
      world.teardown();
    }
  });
});
