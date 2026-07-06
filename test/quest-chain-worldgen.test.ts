// test/quest-chain-worldgen.test.ts
// WX-STORY-REQ-003 — 世界加载时把造世界生成的主线任务大纲（config/quests.json）播种为真正的
// quests 表记录（`seedMainQuestChain` + `loadMainQuestChain`），端到端验证 §3 三条验收标准。
//
// NOTE（同 test/quest-chain.test.ts / test/quest-lifecycle.test.ts 的既有踩坑记录）：
// config-loader.ts / app-context.ts 会把 CONFIGS_DIR 冻结在模块加载时的 cwd —— 必须在
// bootstrapOfflineWorld 的 chdir 之后动态 import，不能在文件顶层静态 import。

import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { bootstrapOfflineWorld, DEFAULT_WORLD_DIR } from "./helpers/world-harness.js";

const QUEST_CHAIN = [
  {
    id: "mainquest_teststory_0",
    giverId: "laozhang",
    type: "talk" as const,
    targetId: "xiaoli",
    title: "拜访小李",
    description: "老张托你去找小李聊聊近况。",
    rewardGold: 20,
    prerequisiteQuestId: null,
  },
  {
    id: "mainquest_teststory_1",
    giverId: "laozhang",
    type: "fetch" as const,
    itemName: "玉佩",
    title: "寻回玉佩",
    description: "老张托你寻回一枚遗失的玉佩。",
    rewardGold: 30,
    prerequisiteQuestId: "mainquest_teststory_0",
  },
];

let tmpDirs: string[] = [];

function copyDirSync(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDirSync(s, d);
    else fs.copyFileSync(s, d);
  }
}

/** 复制 baseline-world 到临时目录，并可选写入 config/quests.json。 */
function makeWorldDir(opts: { withQuestsJson: boolean }): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-story-worldgen-"));
  copyDirSync(DEFAULT_WORLD_DIR, dir);
  tmpDirs.push(dir);
  if (opts.withQuestsJson) {
    fs.writeFileSync(
      path.join(dir, "config", "quests.json"),
      JSON.stringify({ mainQuestChain: QUEST_CHAIN }, null, 2),
    );
  }
  return dir;
}

afterEach(() => {
  for (const dir of tmpDirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // 清理失败不影响测试结果，忽略。
    }
  }
  tmpDirs = [];
});

describe("WX-STORY-REQ-003 — config-loader.loadMainQuestChain", () => {
  it("WX-STORY-AC-003a：存在合法 config/quests.json → 原样读出 mainQuestChain", async () => {
    const worldDir = makeWorldDir({ withQuestsJson: true });
    const world = await bootstrapOfflineWorld({ worldDir });
    try {
      const configLoaderUrl = new URL("../server/src/utils/config-loader.js", import.meta.url).href;
      const { loadMainQuestChain } = await import(configLoaderUrl);
      const chain = loadMainQuestChain();
      expect(chain).toHaveLength(2);
      expect(chain[0].id).toBe("mainquest_teststory_0");
      expect(chain[0].prerequisiteQuestId).toBeNull();
      expect(chain[1].prerequisiteQuestId).toBe("mainquest_teststory_0");
    } finally {
      world.teardown();
    }
  });

  it("WX-STORY-AC-003b：无 config/quests.json（baseline-world 原样）→ 返回 null，不抛错", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const configLoaderUrl = new URL("../server/src/utils/config-loader.js", import.meta.url).href;
      const { loadMainQuestChain } = await import(configLoaderUrl);
      expect(loadMainQuestChain()).toBeNull();
    } finally {
      world.teardown();
    }
  });

  it("损坏的 quests.json（JSON.parse 失败）→ 返回 null，不抛错", async () => {
    const worldDir = makeWorldDir({ withQuestsJson: false });
    fs.writeFileSync(path.join(worldDir, "config", "quests.json"), "{ not valid json");
    const world = await bootstrapOfflineWorld({ worldDir });
    try {
      const configLoaderUrl = new URL("../server/src/utils/config-loader.js", import.meta.url).href;
      const { loadMainQuestChain } = await import(configLoaderUrl);
      expect(loadMainQuestChain()).toBeNull();
    } finally {
      world.teardown();
    }
  });

  it("形状不含 mainQuestChain 数组 → 返回 null，不抛错", async () => {
    const worldDir = makeWorldDir({ withQuestsJson: false });
    fs.writeFileSync(path.join(worldDir, "config", "quests.json"), JSON.stringify({ foo: "bar" }));
    const world = await bootstrapOfflineWorld({ worldDir });
    try {
      const configLoaderUrl = new URL("../server/src/utils/config-loader.js", import.meta.url).href;
      const { loadMainQuestChain } = await import(configLoaderUrl);
      expect(loadMainQuestChain()).toBeNull();
    } finally {
      world.teardown();
    }
  });
});

describe("WX-STORY-REQ-003 — quest-seed.seedMainQuestChain（纯函数级）", () => {
  it("chain 为 null → 返回 0，不做任何事", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const questSeedUrl = new URL("../server/src/services/quest-seed.js", import.meta.url).href;
      const questStoreUrl = new URL("../server/src/store/quest-store.js", import.meta.url).href;
      const { seedMainQuestChain } = await import(questSeedUrl);
      const questStore = await import(questStoreUrl);
      const before = questStore.listAllQuests().length;
      const n = seedMainQuestChain(null, { day: 1, tick: 0 });
      expect(n).toBe(0);
      expect(questStore.listAllQuests().length).toBe(before);
    } finally {
      world.teardown();
    }
  });

  it("chain 为空数组 → 返回 0，不做任何事", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const questSeedUrl = new URL("../server/src/services/quest-seed.js", import.meta.url).href;
      const { seedMainQuestChain } = await import(questSeedUrl);
      expect(seedMainQuestChain([], { day: 1, tick: 0 })).toBe(0);
    } finally {
      world.teardown();
    }
  });

  it("非空 chain → 逐条落库，prerequisiteQuestId 链完整；二次调用幂等不重复插入", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const questSeedUrl = new URL("../server/src/services/quest-seed.js", import.meta.url).href;
      const questStoreUrl = new URL("../server/src/store/quest-store.js", import.meta.url).href;
      const { seedMainQuestChain } = await import(questSeedUrl);
      const questStore = await import(questStoreUrl);

      const n1 = seedMainQuestChain(QUEST_CHAIN as any, { day: 1, tick: 0 });
      expect(n1).toBe(2);
      expect(questStore.getQuest("mainquest_teststory_0")?.prerequisiteQuestId).toBeNull();
      expect(questStore.getQuest("mainquest_teststory_1")?.prerequisiteQuestId).toBe(
        "mainquest_teststory_0",
      );

      // 模拟重启：二次调用不重复插入（INSERT OR IGNORE 幂等），行数不变。
      const before = questStore.listAllQuests().length;
      seedMainQuestChain(QUEST_CHAIN as any, { day: 2, tick: 3 });
      expect(questStore.listAllQuests().length).toBe(before);
      // 且已有行不被覆盖（createdDay 仍是第一次播种时的 1，不是第二次调用传入的 2）。
      expect(questStore.getQuest("mainquest_teststory_0")?.createdDay).toBe(1);
    } finally {
      world.teardown();
    }
  });
});

describe("WX-STORY-REQ-003 — 端到端：世界加载播种主线大纲 + 前置链门禁生效", () => {
  it("WX-STORY-AC-003a：含 config/quests.json 的世界加载后，quests 表出现链记录；第二段在第一段完成前不可见/不可接，完成后可见可接", async () => {
    const worldDir = makeWorldDir({ withQuestsJson: true });
    const world = await bootstrapOfflineWorld({ worldDir });
    try {
      const appContextUrl = new URL("../server/src/services/app-context.js", import.meta.url).href;
      const questServiceUrl = new URL("../server/src/services/quest-service.js", import.meta.url).href;
      const questStoreUrl = new URL("../server/src/store/quest-store.js", import.meta.url).href;
      const { appContext } = await import(appContextUrl);
      const { listVisibleQuests, acceptQuest, completeQuest } = await import(questServiceUrl);
      const questStore = await import(questStoreUrl);

      appContext.worldManager = world.worldManager;
      appContext.characterManager = world.characterManager;

      // 主线播种由 rebuildRuntime() 触发，本 harness 不走完整 AppContext.initialize；
      // 直接调用生产代码同款调用（loadMainQuestChain + seedMainQuestChain）验证落库效果。
      const configLoaderUrl = new URL("../server/src/utils/config-loader.js", import.meta.url).href;
      const questSeedUrl = new URL("../server/src/services/quest-seed.js", import.meta.url).href;
      const { loadMainQuestChain } = await import(configLoaderUrl);
      const { seedMainQuestChain } = await import(questSeedUrl);
      const seeded = seedMainQuestChain(loadMainQuestChain(), world.worldManager.getCurrentTime());
      expect(seeded).toBe(2);

      expect(questStore.getQuest("mainquest_teststory_0")).toBeTruthy();
      expect(questStore.getQuest("mainquest_teststory_1")?.prerequisiteQuestId).toBe(
        "mainquest_teststory_0",
      );

      // 两个角色须同图才能让 offered 任务可见（giverId=laozhang, viewer=xiaoli）。
      world.modules.db
        .getDb()
        .prepare(`UPDATE character_states SET map_id = 'shared_map' WHERE character_id IN (?, ?)`)
        .run("laozhang", "xiaoli");

      // 第一段（无前置）可见；第二段（前置未完成）隐藏。
      let visible = listVisibleQuests("xiaoli");
      expect(visible.find((q: { id: string }) => q.id === "mainquest_teststory_0")).toBeTruthy();
      expect(visible.find((q: { id: string }) => q.id === "mainquest_teststory_1")).toBeUndefined();

      // 接取并试图接取第二段 → 拒绝（prerequisite_unmet）。
      const acceptFirst = acceptQuest("xiaoli", "mainquest_teststory_0");
      expect(acceptFirst.ok).toBe(true);
      const rejectSecond = acceptQuest("xiaoli", "mainquest_teststory_1");
      expect(rejectSecond).toEqual({
        ok: false,
        code: "prerequisite_unmet",
        message: "前置委托尚未完成",
      });

      // 完成第一段（talk 类型：需与 targetId 同图/对话过 —— 直接构造对话事件满足规则）。
      const eventStore = await import(
        new URL("../server/src/store/event-store.js", import.meta.url).href
      );
      const time = world.worldManager.getCurrentTime();
      eventStore.appendEvent({
        id: "dlg_setup_1",
        gameDay: time.day,
        gameTick: time.tick,
        type: "dialogue",
        actorId: "xiaoli",
        targetId: "laozhang",
        location: "main_area",
        data: { participants: ["xiaoli", "laozhang"] },
        tags: ["dialogue"],
      });
      const completeFirst = completeQuest("xiaoli", "mainquest_teststory_0");
      expect(completeFirst.ok).toBe(true);

      // 第二段现在可见且可接。
      visible = listVisibleQuests("xiaoli");
      const stage2 = visible.find((q: { id: string }) => q.id === "mainquest_teststory_1");
      expect(stage2).toBeTruthy();
      expect(stage2?.status).toBe("offered");

      const acceptSecond = acceptQuest("xiaoli", "mainquest_teststory_1");
      expect(acceptSecond.ok).toBe(true);
      expect(questStore.getProgress("mainquest_teststory_1", "xiaoli")?.status).toBe("accepted");
    } finally {
      world.teardown();
    }
  });

  it("WX-STORY-AC-003b：不含 config/quests.json 的世界（baseline-world 原样）加载后，quests 表零主线记录", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const configLoaderUrl = new URL("../server/src/utils/config-loader.js", import.meta.url).href;
      const questSeedUrl = new URL("../server/src/services/quest-seed.js", import.meta.url).href;
      const questStoreUrl = new URL("../server/src/store/quest-store.js", import.meta.url).href;
      const { loadMainQuestChain } = await import(configLoaderUrl);
      const { seedMainQuestChain } = await import(questSeedUrl);
      const questStore = await import(questStoreUrl);

      expect(loadMainQuestChain()).toBeNull();
      const before = questStore.listAllQuests().length;
      const seeded = seedMainQuestChain(loadMainQuestChain(), world.worldManager.getCurrentTime());
      expect(seeded).toBe(0);
      expect(questStore.listAllQuests().length).toBe(before);
    } finally {
      world.teardown();
    }
  });

  it("WX-STORY-AC-003c：同一世界目录二次加载（模拟重启）不重复插入，已完成进度不受影响", async () => {
    const worldDir = makeWorldDir({ withQuestsJson: true });
    const dbPath = path.join(worldDir, "restart-test.sqlite");
    const world = await bootstrapOfflineWorld({ worldDir, dbPath });
    try {
      const configLoaderUrl = new URL("../server/src/utils/config-loader.js", import.meta.url).href;
      const questSeedUrl = new URL("../server/src/services/quest-seed.js", import.meta.url).href;
      const questStoreUrl = new URL("../server/src/store/quest-store.js", import.meta.url).href;
      const { loadMainQuestChain } = await import(configLoaderUrl);
      const { seedMainQuestChain } = await import(questSeedUrl);
      const questStore = await import(questStoreUrl);

      // 第一次"启动"：播种 + 接取第一段。
      seedMainQuestChain(loadMainQuestChain(), world.worldManager.getCurrentTime());
      questStore.markAccepted("mainquest_teststory_0", "xiaoli", 1, 0);
      questStore.markCompleted("mainquest_teststory_0", "xiaoli", 1, 1);

      const countAfterFirstBoot = questStore.listAllQuests().length;
      expect(countAfterFirstBoot).toBe(2);

      // 第二次"启动"（模拟重启）：同一 worldDir 再次播种（同一 DB 文件，未 teardown）。
      const seededAgain = seedMainQuestChain(loadMainQuestChain(), world.worldManager.getCurrentTime());
      expect(seededAgain).toBe(2); // insertQuestIfAbsent 仍逐条调用，但 INSERT OR IGNORE 不产生新行
      expect(questStore.listAllQuests().length).toBe(countAfterFirstBoot); // 未重复插入

      // 已完成进度不受影响。
      const progress = questStore.getProgress("mainquest_teststory_0", "xiaoli");
      expect(progress?.status).toBe("completed");
      expect(progress?.completedDay).toBe(1);
    } finally {
      world.teardown();
      try {
        fs.rmSync(dbPath, { force: true });
      } catch {
        // 忽略清理失败。
      }
    }
  });
});
