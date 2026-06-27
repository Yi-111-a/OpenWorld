import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { initDatabase, getDb, closeDb } from "../server/src/store/db.js";
import {
  insertQuestIfAbsent,
  getQuest,
  listAllQuests,
  listQuestsByGivers,
  getProgress,
  markAccepted,
  markCompleted,
  listProgressForReceiver,
} from "../server/src/store/quest-store.js";
import { seedQuests } from "../server/src/services/quest-seed.js";
import type { QuestRecord } from "../server/src/types/quest.js";
import type { MemoryEntry } from "../server/src/types/character.js";

// WX-QUEST-REQ-002 / WX-QUEST-TEST-002 — 持久化：播种幂等 / 隐式 offered / 重启保持 / CRUD。

beforeAll(() => initDatabase(":memory:"));
afterAll(() => closeDb());
beforeEach(() => {
  getDb().exec("DELETE FROM quests; DELETE FROM quest_progress;");
});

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

const mem = (over: Partial<MemoryEntry>): MemoryEntry => ({
  id: "m1", characterId: "npc_a", type: "reflection", content: "", gameDay: 1, gameTick: 0,
  importance: 8, emotionalValence: 0, emotionalIntensity: 1, relatedCharacters: [], relatedLocation: "main_area",
  relatedObjects: [], tags: [], decayFactor: 1, accessCount: 0, isLongTerm: false, ...over,
});

describe("quest-store CRUD", () => {
  it("插入 + 读取 + 按 giver 查询", () => {
    insertQuestIfAbsent(quest());
    const q = getQuest("quest_1");
    expect(q?.giverId).toBe("npc_a");
    expect(q?.rewardGold).toBe(26);
    expect(q?.itemName).toBe("玉佩");
    expect(listAllQuests()).toHaveLength(1);
    expect(listQuestsByGivers(["npc_a"])).toHaveLength(1);
    expect(listQuestsByGivers(["npc_x"])).toHaveLength(0);
  });

  it("offered = 隐式：接取前 getProgress 为 null；markAccepted → accepted；markCompleted → completed", () => {
    insertQuestIfAbsent(quest());
    expect(getProgress("quest_1", "npc_player")).toBeNull(); // 隐式 offered
    markAccepted("quest_1", "npc_player", 1, 5);
    expect(getProgress("quest_1", "npc_player")?.status).toBe("accepted");
    expect(getProgress("quest_1", "npc_player")?.acceptedTick).toBe(5);
    markCompleted("quest_1", "npc_player", 1, 9);
    const p = getProgress("quest_1", "npc_player");
    expect(p?.status).toBe("completed");
    expect(p?.completedTick).toBe(9);
    expect(listProgressForReceiver("npc_player")).toHaveLength(1);
  });

  it("insertQuestIfAbsent 幂等：二次插入不覆盖", () => {
    insertQuestIfAbsent(quest({ rewardGold: 26 }));
    insertQuestIfAbsent(quest({ rewardGold: 999 })); // 同 id → 应被忽略
    expect(getQuest("quest_1")?.rewardGold).toBe(26);
    expect(listAllQuests()).toHaveLength(1);
  });
});

describe("seedQuests：确定性派生 + 幂等 + 重启保持", () => {
  const npcs = [{ id: "npc_a", name: "王掌柜" }];
  const memoriesById: Record<string, MemoryEntry[]> = {
    npc_a: [mem({ id: "m_f", content: "丢了一支牧笛，想找回。", relatedObjects: ["牧笛"], importance: 8 })],
  };
  const deps = { npcs, getMemories: (id: string) => memoriesById[id] || [], gameTime: { day: 1, tick: 0 } };

  it("①播种后 quests 非空、reward>0；接取前 progress=null（隐式 offered）", () => {
    const n = seedQuests(deps);
    expect(n).toBe(1);
    const all = listAllQuests();
    expect(all).toHaveLength(1);
    expect(all[0].giverId).toBe("npc_a");
    expect(all[0].rewardGold).toBeGreaterThan(0);
    expect(getProgress(all[0].id, "npc_player")).toBeNull();
  });

  it("②二次 seedQuests（重启）不重复插入、已 accepted 进度保持", () => {
    seedQuests(deps);
    const qid = listAllQuests()[0].id;
    markAccepted(qid, "npc_player", 1, 3);
    // 模拟重启：再播种一次。
    seedQuests(deps);
    expect(listAllQuests()).toHaveLength(1); // 不重复
    expect(getProgress(qid, "npc_player")?.status).toBe("accepted"); // 进度保持
  });
});
