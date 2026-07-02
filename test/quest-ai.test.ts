import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { initDatabase, closeDb, getDb } from "../server/src/store/db.js";
import { reloadConfigs } from "../server/src/utils/config-loader.js";
import { __resetControlColumnCacheForTests, clearAllControlled } from "../server/src/store/character-state-store.js";
import * as economyStore from "../server/src/store/economy-store.js";
import * as memoryStore from "../server/src/store/memory-store.js";
import * as questStore from "../server/src/store/quest-store.js";
import { WorldManager } from "../server/src/core/world-manager.js";
import { CharacterManager } from "../server/src/core/character-manager.js";
import { appContext } from "../server/src/services/app-context.js";
import { seedEconomy } from "../server/src/services/economy-seed.js";
import { seedQuests } from "../server/src/services/quest-seed.js";
import { stepAiQuests } from "../server/src/services/quest-ai.js";
import { resolveAiQuestPick } from "../server/src/core/quests.js";
import { generateId } from "../server/src/utils/id-generator.js";
import { designMultiMapWorld } from "../orchestrator/src/multi-map-designer.mjs";
import { writeMultiMapWorld } from "../generators/map/src/multi-map-runner.mjs";

// WX-QUEST-REQ-007 / WX-QUEST-TEST-007 — AI 自主接取/完成（模拟驱动、确定性、有界）。

let worldDir: string;
const GIVER = "npc_main_street_1";
const AI = "npc_main_street_0"; // 非被控 AI
let qid = "";

beforeAll(async () => {
  worldDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-questai-"));
  const design = await designMultiMapWorld("宋朝汴京：主街连衙门");
  await writeMultiMapWorld(design, worldDir);
  initDatabase(path.join(worldDir, "state.db"));
  __resetControlColumnCacheForTests();
  reloadConfigs();
  const wm = new WorldManager();
  wm.initialize(worldDir);
  const cm = new CharacterManager(wm);
  cm.initialize();
  seedEconomy(cm.getAllProfiles(), worldDir);
  appContext.worldManager = wm;
  appContext.characterManager = cm;
  clearAllControlled(); // 全部为 AI（无被控）

  const time = wm.getCurrentTime();
  cm.memoryManager.addMemory({
    characterId: GIVER, type: "experience", content: "丢了一支牧笛，想找回。", gameTime: time,
    importance: 8, emotionalValence: -1, emotionalIntensity: 3, relatedObjects: ["牧笛"], relatedLocation: "main_area", tags: ["loss"],
  });
  seedQuests({ npcs: cm.getAllProfiles().map((p) => ({ id: p.id, name: p.name })), getMemories: (id) => memoryStore.getMemoriesByCharacter(id), gameTime: time });
  qid = questStore.listQuestsByGivers([GIVER])[0]?.id ?? "";
});

afterAll(() => {
  closeDb();
  try { fs.rmSync(worldDir, { recursive: true, force: true }); } catch { /* best effort */ }
});

describe("resolveAiQuestPick（纯函数，WX-QUEST-REQ-009 分散接取）", () => {
  it("按 fnv1a(aiId|questId) 升序分散选取：不同 AI 偏好互异、同一 AI 两次一致", () => {
    // 构造哈希可分的 id：ai_2 → quest_a、ai_0 → quest_b（预先计算的确定性哈希序）。
    const offered = [
      { id: "quest_a", giverId: "g1" },
      { id: "quest_b", giverId: "g2" },
    ];
    // 不同 AI 对同一 offered 列表产生分散偏好（非全员抢字典序首个）。
    expect(resolveAiQuestPick("ai_2", offered)).toBe("quest_a");
    expect(resolveAiQuestPick("ai_0", offered)).toBe("quest_b");
    expect(resolveAiQuestPick("ai_2", offered)).not.toBe(resolveAiQuestPick("ai_0", offered));
    // 同一 AI 两次调用结果一致（纯函数、确定性）。
    expect(resolveAiQuestPick("ai_2", offered)).toBe(resolveAiQuestPick("ai_2", offered));
  });

  it("排除自身委托、空列表返回 null", () => {
    expect(resolveAiQuestPick("ai", [{ id: "quest_x", giverId: "ai" }])).toBeNull(); // 只有自身委托
    expect(resolveAiQuestPick("ai", [])).toBeNull();
  });
});

describe("stepAiQuests（模拟驱动）", () => {
  it("AI 接取一个同图 offered 任务 → accepted + quest_accepted 事件（actorId=AI）", () => {
    expect(qid).toMatch(/^quest_/);
    expect(questStore.getProgress(qid, AI)).toBeNull(); // 接取前隐式 offered
    const r = stepAiQuests([AI], 4);
    expect(r.accepted).toContain(qid);
    expect(questStore.getProgress(qid, AI)?.status).toBe("accepted");
    const ev = getDb().prepare(`SELECT * FROM events WHERE type='quest_accepted' AND actor_id=?`).get(AI) as { target_id: string } | undefined;
    expect(ev?.target_id).toBe(GIVER);
  });

  it("AI 在条件满足时经同一规则完成 → 钱包+reward、completed、事件、给予者记忆", () => {
    // 已 accepted（上例）。放入目标物品 → 条件满足。
    economyStore.addInventoryItem({ id: generateId(), ownerId: AI, kind: "misc", name: "牧笛", qty: 1, day: 1, tick: 0 });
    const gold0 = economyStore.getGold(AI);
    const reward = questStore.getQuest(qid)!.rewardGold;
    const r = stepAiQuests([AI], 4);
    expect(r.completed).toContain(qid);
    expect(questStore.getProgress(qid, AI)?.status).toBe("completed");
    expect(economyStore.getGold(AI)).toBe(gold0 + reward);
    const ev = getDb().prepare(`SELECT * FROM events WHERE type='quest_completed' AND actor_id=?`).get(AI) as { target_id: string } | undefined;
    expect(ev?.target_id).toBe(GIVER);
    const mems = memoryStore.getMemoriesByCharacter(GIVER, { tags: ["quest"] });
    expect(mems.some((m) => m.content.includes("帮我完成"))).toBe(true);
  });

  it("有界：maxPerTick 限制单 tick 动作数", () => {
    // 注入多个同图 offered 任务给多个 AI，maxPerTick=1 → 至多 1 个动作。
    for (let i = 0; i < 4; i++) {
      questStore.insertQuestIfAbsent({ id: `quest_bulk_${i}`, giverId: GIVER, type: "talk", itemName: undefined, targetId: "npc_main_street_2", title: `批量${i}`, description: "", rewardGold: 10, rewardItems: undefined, memorySourceId: "m", createdDay: 1, createdTick: 0 });
    }
    const ais = ["npc_main_street_2", "npc_yamen_0", "npc_yamen_1"]; // 多个 AI
    const r = stepAiQuests(ais, 1);
    expect(r.accepted.length + r.completed.length).toBeLessThanOrEqual(1);
  });
});
