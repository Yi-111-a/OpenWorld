// test/quest-lifecycle.test.ts
// WX-QUEST-REQ-010 — 任务生命周期两件事：
//  (a) 不再只在世界加载时播种一次：跨游戏日边界重新扫描全体 NPC 记忆，把活跑期间新产生的
//      合格记忆（如导演系统写入的）也派生成任务（此前的缺口：真机永远看不到新任务）。
//  (b) 长期无人接取的 offer 过期下架（availability: open → expired），避免定期重扫描堆积出
//      永远清不掉的任务列表；已 accepted/completed 的进度永不受影响。

// NOTE: db.ts / quest-store.ts / core/quests.ts import NEITHER config-loader NOR app-context
// (verified: only plain store/db + reputation.ts), so they are safe to static-import — same
// precedent as test/quest-store.test.ts. quest-service.ts (via app-context.ts) DOES pull in
// config-loader.ts, whose CONFIGS_DIR is a module-load-time singleton resolved from
// process.cwd() — a static top-level import here would freeze it against the repo-root cwd
// when this file runs in isolation (memory: harness tests must not static-import server
// modules that touch config-loader). It is dynamically imported after bootstrapOfflineWorld's
// chdir instead (mirrors test/brain-bridge.test.ts's loadBridge pattern).
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { initDatabase, getDb, closeDb } from "../server/src/store/db.js";
import {
  insertQuestIfAbsent,
  expireStaleOfferedQuests,
  markAccepted,
  markCompleted,
  markAbandoned,
  getQuest,
  __resetAvailabilityColumnCacheForTests,
} from "../server/src/store/quest-store.js";
import { resolveAcceptQuest, QUEST_OFFER_EXPIRE_AFTER_DAYS } from "../server/src/core/quests.js";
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

describe("WX-QUEST-REQ-010 — expireStaleOfferedQuests (store, pure)", () => {
  beforeAll(() => initDatabase(":memory:"));
  afterAll(() => closeDb());
  beforeEach(() => {
    getDb().exec("DELETE FROM quests; DELETE FROM quest_progress;");
    __resetAvailabilityColumnCacheForTests();
  });

  it("新任务默认 availability='open'", () => {
    insertQuestIfAbsent(quest());
    expect(getQuest("quest_1")?.availability).toBe("open");
  });

  it("创建已超阈值天数、从未被任何人接取 → 过期为 'expired'", () => {
    insertQuestIfAbsent(quest({ createdDay: 1 }));
    const currentDay = 1 + QUEST_OFFER_EXPIRE_AFTER_DAYS;
    const n = expireStaleOfferedQuests(currentDay, QUEST_OFFER_EXPIRE_AFTER_DAYS);
    expect(n).toBe(1);
    expect(getQuest("quest_1")?.availability).toBe("expired");
  });

  it("未到阈值天数 → 仍是 'open'", () => {
    insertQuestIfAbsent(quest({ createdDay: 1 }));
    const currentDay = 1 + QUEST_OFFER_EXPIRE_AFTER_DAYS - 1; // 差一天，未到阈值
    const n = expireStaleOfferedQuests(currentDay, QUEST_OFFER_EXPIRE_AFTER_DAYS);
    expect(n).toBe(0);
    expect(getQuest("quest_1")?.availability).toBe("open");
  });

  it("已被接取（accepted）→ 永不过期，即使创建已很久", () => {
    insertQuestIfAbsent(quest({ createdDay: 1 }));
    markAccepted("quest_1", "npc_player", 1, 5);
    const n = expireStaleOfferedQuests(1 + QUEST_OFFER_EXPIRE_AFTER_DAYS + 10, QUEST_OFFER_EXPIRE_AFTER_DAYS);
    expect(n).toBe(0);
    expect(getQuest("quest_1")?.availability).toBe("open");
  });

  it("已完成（completed）→ 永不过期", () => {
    insertQuestIfAbsent(quest({ createdDay: 1 }));
    markAccepted("quest_1", "npc_player", 1, 5);
    markCompleted("quest_1", "npc_player", 1, 9);
    const n = expireStaleOfferedQuests(1 + QUEST_OFFER_EXPIRE_AFTER_DAYS + 10, QUEST_OFFER_EXPIRE_AFTER_DAYS);
    expect(n).toBe(0);
    expect(getQuest("quest_1")?.availability).toBe("open");
  });

  it("接取后又放弃（回到 offered）、且已超阈值 → 仍会过期（不是永久豁免）", () => {
    insertQuestIfAbsent(quest({ createdDay: 1 }));
    markAccepted("quest_1", "npc_player", 1, 5);
    markAbandoned("quest_1", "npc_player");
    const n = expireStaleOfferedQuests(1 + QUEST_OFFER_EXPIRE_AFTER_DAYS, QUEST_OFFER_EXPIRE_AFTER_DAYS);
    expect(n).toBe(1);
    expect(getQuest("quest_1")?.availability).toBe("expired");
  });

  it("幂等：对已 expired 的任务重复调用不重复计数", () => {
    insertQuestIfAbsent(quest({ createdDay: 1 }));
    const currentDay = 1 + QUEST_OFFER_EXPIRE_AFTER_DAYS;
    expect(expireStaleOfferedQuests(currentDay, QUEST_OFFER_EXPIRE_AFTER_DAYS)).toBe(1);
    expect(expireStaleOfferedQuests(currentDay, QUEST_OFFER_EXPIRE_AFTER_DAYS)).toBe(0);
  });
});

describe("WX-QUEST-REQ-010 — resolveAcceptQuest 拒绝已过期任务", () => {
  it("availability='expired' → ok=false code='expired'，未指定时（旧调用点）默认视为 'open'", () => {
    const base = { quest: { id: "q1", giverId: "giver" }, progress: null, actorId: "actor", sameMap: true };
    expect(resolveAcceptQuest({ ...base, quest: { ...base.quest, availability: "expired" } })).toEqual({
      ok: false,
      code: "expired",
      message: "委托已过期",
    });
    expect(resolveAcceptQuest({ ...base, quest: { ...base.quest, availability: "open" } }).ok).toBe(true);
    expect(resolveAcceptQuest(base).ok).toBe(true); // availability 缺省 → 视为 open，行为不变
  });
});

describe("WX-QUEST-REQ-010 — listVisibleQuests 隐藏过期 offer", () => {
  // listVisibleQuests 的"同图"判定要求两边 mapId 非空且相等（quest-flow.test.ts 因此改用真实
  // 多图世界）；这里改为最小成本地把 baseline-world 两个角色的 map_id 手动拨到同一非空值。
  const GIVER = "laozhang";
  const VIEWER = "xiaoli";

  it("过期且从未接取 → 不出现在同图 viewer 的可见任务里；对照：未过期的同图 offer 正常可见", async () => {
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

      questStore.insertQuestIfAbsent(quest({ id: "quest_exp", giverId: GIVER, createdDay: 1 }));
      questStore.insertQuestIfAbsent(quest({ id: "quest_open", giverId: GIVER, createdDay: 1 }));
      // 只把 quest_exp 直接标记为 expired（绕开阈值计算，这里只测 listVisibleQuests 的过滤行为，
      // 阈值/天数判定已在上面的 expireStaleOfferedQuests 单测里覆盖过了）。
      world.modules.db.getDb().prepare(`UPDATE quests SET availability = 'expired' WHERE id = 'quest_exp'`).run();

      const visible: Array<{ id: string }> = listVisibleQuests(VIEWER);
      expect(visible.find((q) => q.id === "quest_exp")).toBeUndefined();
      expect(visible.find((q) => q.id === "quest_open")).toBeTruthy();
    } finally {
      world.teardown();
    }
  });
});

describe("WX-QUEST-REQ-010 — 引擎接线：跨游戏日重新扫描记忆 + 过期扫除", () => {
  afterEach(() => {
    delete process.env.WX_AGENT_BRAIN;
  });

  let dbCounter = 0;
  function dbPathFor(label: string): string {
    dbCounter++;
    return path.join(os.tmpdir(), `wx-quest-lifecycle-${label}-${Date.now()}-${dbCounter}.sqlite`);
  }

  it("活跑期间新增的合格记忆，在下一次跨日边界被扫描出新任务（此前只在世界加载时播种一次）", async () => {
    // 跨游戏日边界会触发日终快照（snapshot-store 复制 DB 文件），:memory: 无文件可复制
    // （同 WX-EXP-REQ-001 的既有模式），需要真实文件路径的 DB。
    const dbPath = dbPathFor("reseed");
    const world = await bootstrapOfflineWorld({ dbPath });
    try {
      const questStore = await import("../server/src/store/quest-store.js");
      const before = questStore.listQuestsByGivers(["laozhang"]);
      expect(before).toHaveLength(0); // 开局无质任务信号记忆 → 无任务（复现真机现状）

      const time = world.worldManager.getCurrentTime();
      world.characterManager.memoryManager.addMemory({
        characterId: "laozhang",
        type: "experience",
        content: "丢了一把心爱的紫砂壶，想找回。",
        gameTime: time,
        importance: 8,
        emotionalValence: -1,
        emotionalIntensity: 3,
        relatedObjects: ["紫砂壶"],
        relatedLocation: "teahouse",
        tags: ["loss"],
      });

      // 推进到下一个跨游戏日边界（scene.json：15 分钟/tick、96 tick/天）。
      for (let i = 0; i < 100 && world.worldManager.getCurrentTime().day === time.day; i++) {
        await world.engine.simulateTick();
      }
      expect(world.worldManager.getCurrentTime().day).toBeGreaterThan(time.day);

      const after = questStore.listQuestsByGivers(["laozhang"]);
      expect(after.length).toBeGreaterThan(0);
      expect(after[0].itemName).toBe("紫砂壶");
    } finally {
      world.teardown();
      fs.rmSync(dbPath, { force: true });
    }
  });

  it("长期无人接取的任务在跨日边界被自动过期（不再堆积无限任务）", async () => {
    const dbPath = dbPathFor("expire");
    const world = await bootstrapOfflineWorld({ dbPath });
    try {
      const questStore = await import("../server/src/store/quest-store.js");
      const staleId = "quest_manual_stale";
      questStore.insertQuestIfAbsent({
        id: staleId,
        giverId: "laozhang",
        type: "fetch",
        itemName: "旧扇子",
        targetId: undefined,
        title: "替老张寻旧扇子",
        description: "",
        rewardGold: 10,
        rewardItems: undefined,
        memorySourceId: "m_manual",
        createdDay: 1,
        createdTick: 0,
      });
      // 手动把"创建日"往前拨到早于阈值，模拟它已经挂了很久没人接（不用真的跑几百 tick）。
      world.modules.db
        .getDb()
        .prepare(`UPDATE quests SET created_day = 1 WHERE id = ?`)
        .run(staleId);
      expect(questStore.getQuest(staleId)?.availability).toBe("open");

      const time = world.worldManager.getCurrentTime();
      // 推进跨过 (QUEST_OFFER_EXPIRE_AFTER_DAYS + 1) 个日边界，确保 currentDay - 1 >= 阈值。
      let daysCrossed = 0;
      let lastDay = time.day;
      for (let i = 0; i < 900 && daysCrossed <= 4; i++) {
        await world.engine.simulateTick();
        const d = world.worldManager.getCurrentTime().day;
        if (d !== lastDay) {
          daysCrossed++;
          lastDay = d;
        }
      }

      expect(questStore.getQuest(staleId)?.availability).toBe("expired");
    } finally {
      world.teardown();
      fs.rmSync(dbPath, { force: true });
    }
  });
});
