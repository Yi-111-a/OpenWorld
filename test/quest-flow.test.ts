import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { initDatabase, closeDb, getDb } from "../server/src/store/db.js";
import { reloadConfigs } from "../server/src/utils/config-loader.js";
import {
  __resetControlColumnCacheForTests,
  setControlledBy,
  clearAllControlled,
} from "../server/src/store/character-state-store.js";
import * as economyStore from "../server/src/store/economy-store.js";
import * as memoryStore from "../server/src/store/memory-store.js";
import * as questStore from "../server/src/store/quest-store.js";
import { appendEvent } from "../server/src/store/event-store.js";
import { WorldManager } from "../server/src/core/world-manager.js";
import { CharacterManager } from "../server/src/core/character-manager.js";
import { appContext } from "../server/src/services/app-context.js";
import { seedEconomy } from "../server/src/services/economy-seed.js";
import { seedQuests } from "../server/src/services/quest-seed.js";
import { generateId } from "../server/src/utils/id-generator.js";
import questsRouter from "../server/src/api/routes/quests.js";
import { designMultiMapWorld } from "../orchestrator/src/multi-map-designer.mjs";
import { writeMultiMapWorld } from "../generators/map/src/multi-map-runner.mjs";

// WX-QUEST-REQ-003/004/005 / WX-QUEST-TEST-003/004/005 — 接取 / 完成发奖 / 非法被拒。

let app: express.Express;
let worldDir: string;
const GIVER = "npc_main_street_1"; // fetch 任务的委托人（同图）
const RECEIVER = "npc_main_street_0"; // 玩家接任务的角色
const TALK_GIVER = "npc_main_street_2"; // talk 任务委托人
const TALK_TARGET = "npc_main_street_1"; // talk 目标
const CROSS_GIVER = "npc_yamen_0"; // 跨图委托人

let fetchQid = "";
let talkQid = "";
let crossQid = "";

function buildRuntime() {
  __resetControlColumnCacheForTests();
  reloadConfigs();
  const wm = new WorldManager();
  wm.initialize(worldDir);
  const cm = new CharacterManager(wm);
  cm.initialize();
  seedEconomy(cm.getAllProfiles(), worldDir);
  appContext.worldManager = wm;
  appContext.characterManager = cm;
}

beforeAll(async () => {
  worldDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-quest-"));
  const design = await designMultiMapWorld("宋朝汴京：主街连衙门");
  await writeMultiMapWorld(design, worldDir);
  initDatabase(path.join(worldDir, "state.db"));
  buildRuntime();

  const time = appContext.worldManager.getCurrentTime();
  // 给委托人注入 quest-signal 记忆 → seedQuests 派生任务。
  appContext.characterManager.memoryManager.addMemory({
    characterId: GIVER, type: "experience", content: "丢了一支牧笛，想找回。", gameTime: time,
    importance: 8, emotionalValence: -1, emotionalIntensity: 3, relatedObjects: ["牧笛"], relatedLocation: "main_area", tags: ["loss"],
  });
  appContext.characterManager.memoryManager.addMemory({
    characterId: TALK_GIVER, type: "experience", content: "想请人去打听些消息。", gameTime: time,
    importance: 8, emotionalValence: 0, emotionalIntensity: 2, relatedCharacters: [TALK_TARGET], relatedLocation: "main_area", tags: ["info"],
  });
  appContext.characterManager.memoryManager.addMemory({
    characterId: CROSS_GIVER, type: "experience", content: "想找回一卷案卷。", gameTime: time,
    importance: 8, emotionalValence: -1, emotionalIntensity: 3, relatedObjects: ["案卷"], relatedLocation: "main_area", tags: ["loss"],
  });

  const profiles = appContext.characterManager.getAllProfiles();
  seedQuests({
    npcs: profiles.map((p) => ({ id: p.id, name: p.name })),
    getMemories: (id) => memoryStore.getMemoriesByCharacter(id),
    gameTime: time,
    resolveName: (id) => { try { return appContext.characterManager.getProfile(id).name; } catch { return undefined; } },
  });
  fetchQid = questStore.listQuestsByGivers([GIVER])[0]?.id ?? "";
  talkQid = questStore.listQuestsByGivers([TALK_GIVER])[0]?.id ?? "";
  crossQid = questStore.listQuestsByGivers([CROSS_GIVER])[0]?.id ?? "";

  app = express();
  app.use(express.json());
  app.use("/api", questsRouter);
});

afterAll(() => {
  closeDb();
  try { fs.rmSync(worldDir, { recursive: true, force: true }); } catch { /* best effort */ }
});

beforeEach(() => {
  clearAllControlled();
});

describe("seedQuests 派生（前置）", () => {
  it("委托人由记忆派生出 fetch/talk 任务", () => {
    expect(fetchQid).toMatch(/^quest_/);
    expect(questStore.getQuest(fetchQid)?.type).toBe("fetch");
    expect(questStore.getQuest(fetchQid)?.itemName).toBe("牧笛");
    expect(questStore.getQuest(talkQid)?.type).toBe("talk");
  });
});

describe("WX-QUEST-AC-003 接取", () => {
  it("被控 receiver 接取 offered → accepted + quest_accepted 事件", async () => {
    setControlledBy(RECEIVER, "player");
    const res = await request(app).post("/api/quest/accept").send({ questId: fetchQid, characterId: RECEIVER });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(questStore.getProgress(fetchQid, RECEIVER)?.status).toBe("accepted");
    const ev = getDb().prepare(`SELECT * FROM events WHERE type='quest_accepted' AND actor_id=?`).get(RECEIVER) as { target_id: string } | undefined;
    expect(ev?.target_id).toBe(GIVER);
  });

  it("未被控 → 409，状态不变（仍 accepted 自上例，但无新事件且非被控被拒）", async () => {
    // 用一个尚未接取的任务（talk）确保"状态不变"可断言。
    const before = questStore.getProgress(talkQid, RECEIVER);
    const res = await request(app).post("/api/quest/accept").send({ questId: talkQid, characterId: RECEIVER });
    expect(res.status).toBe(409);
    expect(questStore.getProgress(talkQid, RECEIVER)).toEqual(before); // 仍为 null（隐式 offered）
  });

  it("跨图委托人 → 409 cross_map", async () => {
    setControlledBy(RECEIVER, "player");
    const res = await request(app).post("/api/quest/accept").send({ questId: crossQid, characterId: RECEIVER });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("cross_map");
  });
});

describe("WX-QUEST-AC-004 完成 + 发奖", () => {
  it("fetch：背包有物 → 完成发奖（钱包+reward、物品扣减、completed、事件、给予者记忆）", async () => {
    setControlledBy(RECEIVER, "player");
    // 确保已接取。
    await request(app).post("/api/quest/accept").send({ questId: fetchQid, characterId: RECEIVER });
    // 放入目标物品。
    economyStore.addInventoryItem({ id: generateId(), ownerId: RECEIVER, kind: "misc", name: "牧笛", qty: 1, day: 1, tick: 0 });
    const gold0 = economyStore.getGold(RECEIVER);
    const reward = questStore.getQuest(fetchQid)!.rewardGold;

    const res = await request(app).post("/api/quest/complete").send({ questId: fetchQid, characterId: RECEIVER });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(economyStore.getGold(RECEIVER)).toBe(gold0 + reward);
    expect(economyStore.getInventory(RECEIVER).some((i) => i.name === "牧笛")).toBe(false); // 已扣减
    expect(questStore.getProgress(fetchQid, RECEIVER)?.status).toBe("completed");
    const ev = getDb().prepare(`SELECT * FROM events WHERE type='quest_completed' AND actor_id=?`).get(RECEIVER) as { target_id: string } | undefined;
    expect(ev?.target_id).toBe(GIVER);
    const mems = memoryStore.getMemoriesByCharacter(GIVER, { tags: ["quest"] });
    expect(mems.some((m) => m.content.includes("帮我完成"))).toBe(true);
  });

  it("重启后 completed 保持，且不可二次发奖", async () => {
    setControlledBy(RECEIVER, "player");
    const goldBefore = economyStore.getGold(RECEIVER);
    // 重启：关库重开 + 重建运行时 + 再播种（不覆盖）。
    closeDb();
    initDatabase(path.join(worldDir, "state.db"));
    buildRuntime();
    setControlledBy(RECEIVER, "player");
    expect(questStore.getProgress(fetchQid, RECEIVER)?.status).toBe("completed");
    const res = await request(app).post("/api/quest/complete").send({ questId: fetchQid, characterId: RECEIVER });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("already_completed");
    expect(economyStore.getGold(RECEIVER)).toBe(goldBefore); // 不二次发奖
  });

  it("talk：已与目标对话 → 完成", async () => {
    setControlledBy(RECEIVER, "player");
    await request(app).post("/api/quest/accept").send({ questId: talkQid, characterId: RECEIVER });
    const time = appContext.worldManager.getCurrentTime();
    appendEvent({ id: generateId(), gameDay: time.day, gameTick: time.tick, type: "dialogue", actorId: RECEIVER, targetId: TALK_TARGET, location: "main_area", data: { participants: [RECEIVER, TALK_TARGET] }, tags: ["dialogue"] });
    const res = await request(app).post("/api/quest/complete").send({ questId: talkQid, characterId: RECEIVER });
    expect(res.status).toBe(200);
    expect(questStore.getProgress(talkQid, RECEIVER)?.status).toBe("completed");
  });
});

describe("WX-QUEST-AC-005 非法/越界被拒（状态不变）", () => {
  it("未接取就完成 → 409 not_accepted，状态不变", async () => {
    setControlledBy(RECEIVER, "player");
    // crossQid 从未接取（且跨图），用同图但未接取的：先造一个未接取的 fetch（已被完成）→ 用 talk 重置不便。
    // 直接断言：completeQuest 对未接取（隐式 offered）任务返回 not_accepted。用一个全新未接取任务。
    const freshId = "quest_fresh_unaccepted";
    questStore.insertQuestIfAbsent({ id: freshId, giverId: GIVER, type: "fetch", itemName: "灯", targetId: undefined, title: "采办灯", description: "", rewardGold: 10, rewardItems: undefined, memorySourceId: "m", createdDay: 1, createdTick: 0 });
    const gold0 = economyStore.getGold(RECEIVER);
    const res = await request(app).post("/api/quest/complete").send({ questId: freshId, characterId: RECEIVER });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("not_accepted");
    expect(economyStore.getGold(RECEIVER)).toBe(gold0);
  });

  it("条件未满足（fetch 无物）→ 409 condition_unmet", async () => {
    setControlledBy(RECEIVER, "player");
    const id = "quest_need_item";
    questStore.insertQuestIfAbsent({ id, giverId: GIVER, type: "fetch", itemName: "稀有玉", targetId: undefined, title: "采玉", description: "", rewardGold: 12, rewardItems: undefined, memorySourceId: "m", createdDay: 1, createdTick: 0 });
    await request(app).post("/api/quest/accept").send({ questId: id, characterId: RECEIVER });
    const res = await request(app).post("/api/quest/complete").send({ questId: id, characterId: RECEIVER });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("condition_unmet");
  });

  it("非被控完成 → 409 not_controlled，状态不变", async () => {
    clearAllControlled();
    const res = await request(app).post("/api/quest/complete").send({ questId: fetchQid, characterId: RECEIVER });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("not_controlled");
  });

  it("接取不存在的任务 → 404 not_found", async () => {
    setControlledBy(RECEIVER, "player");
    const res = await request(app).post("/api/quest/accept").send({ questId: "quest_nope", characterId: RECEIVER });
    expect(res.status).toBe(404);
  });
});
