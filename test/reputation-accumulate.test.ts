import { describe, it, expect, beforeAll, afterAll } from "vitest";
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
import * as reputationStore from "../server/src/store/reputation-store.js";
import { WorldManager } from "../server/src/core/world-manager.js";
import { CharacterManager } from "../server/src/core/character-manager.js";
import { appContext } from "../server/src/services/app-context.js";
import { seedEconomy } from "../server/src/services/economy-seed.js";
import { seedQuests } from "../server/src/services/quest-seed.js";
import { applyReputationForEvent } from "../server/src/services/reputation-service.js";
import { generateId } from "../server/src/utils/id-generator.js";
import economyRouter from "../server/src/api/routes/economy.js";
import questsRouter from "../server/src/api/routes/quests.js";
import { designMultiMapWorld } from "../orchestrator/src/multi-map-designer.mjs";
import { writeMultiMapWorld } from "../generators/map/src/multi-map-runner.mjs";

// WX-REP-REQ-003 / WX-REP-AC-003 — 事件驱动累积：买/卖/完成任务在既有单事务内更新声望 + reputation_changed；
// 既有事件/记忆不变；主变化失败则声望零变化；LLM 不参与（纯规则映射）。

let app: express.Express;
let worldDir: string;
const BUYER = "npc_main_street_0"; // 买家
const SELLER = "npc_main_street_1"; // 卖家 / 委托人
const QUEST_RECEIVER = "npc_main_street_2"; // 完成委托者（与买家不同 → 声望对独立）

let fetchQid = "";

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

function countReputationEvents(): number {
  return (getDb().prepare(`SELECT COUNT(*) AS n FROM events WHERE type='reputation_changed'`).get() as { n: number }).n;
}

beforeAll(async () => {
  worldDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-rep-acc-"));
  const design = await designMultiMapWorld("宋朝汴京：主街连衙门");
  await writeMultiMapWorld(design, worldDir);
  initDatabase(path.join(worldDir, "state.db"));
  buildRuntime();

  const time = appContext.worldManager.getCurrentTime();
  appContext.characterManager.memoryManager.addMemory({
    characterId: SELLER, type: "experience", content: "丢了一支牧笛，想找回。", gameTime: time,
    importance: 8, emotionalValence: -1, emotionalIntensity: 3, relatedObjects: ["牧笛"], relatedLocation: "main_area", tags: ["loss"],
  });
  seedQuests({
    npcs: appContext.characterManager.getAllProfiles().map((p) => ({ id: p.id, name: p.name })),
    getMemories: (id) => memoryStore.getMemoriesByCharacter(id),
    gameTime: time,
    resolveName: (id) => { try { return appContext.characterManager.getProfile(id).name; } catch { return undefined; } },
  });
  fetchQid = questStore.listQuestsByGivers([SELLER])[0]?.id ?? "";

  app = express();
  app.use(express.json());
  app.use("/api", economyRouter);
  app.use("/api", questsRouter);
});

afterAll(() => {
  closeDb();
  try { fs.rmSync(worldDir, { recursive: true, force: true }); } catch { /* best effort */ }
});

describe("买入累积声望（npc_goods_sold → +3）", () => {
  it("一次合法 /api/buy：seller→buyer +3 + reputation_changed 落库；既有事件/记忆不变", async () => {
    clearAllControlled();
    setControlledBy(BUYER, "player");
    economyStore.setGold(BUYER, 500);

    const before = reputationStore.getReputation(SELLER, BUYER);
    expect(before).toBe(0); // 买卖前陌生
    const good = economyStore.getVendorGoods(SELLER)[0];

    const res = await request(app).post("/api/buy").send({ buyerId: BUYER, npcId: SELLER, goodId: good.goodId, qty: 1 });
    expect(res.status).toBe(200);

    // 声望 +3。
    expect(reputationStore.getReputation(SELLER, BUYER)).toBe(3);

    // reputation_changed 事件落库，data 正确。
    const ev = getDb().prepare(`SELECT * FROM events WHERE type='reputation_changed' AND actor_id=? AND target_id=?`).get(BUYER, SELLER) as { data: string } | undefined;
    expect(ev).toBeTruthy();
    const data = JSON.parse(ev!.data);
    expect(data).toMatchObject({ holderId: SELLER, towardId: BUYER, sourceType: "npc_goods_sold", delta: 3, scoreBefore: 0, scoreAfter: 3 });

    // 既有 npc_goods_sold 事件仍在；卖家 trade 记忆仍在（声望是独立附加沉淀）。
    const sold = getDb().prepare(`SELECT * FROM events WHERE type='npc_goods_sold' AND actor_id=?`).get(BUYER);
    expect(sold).toBeTruthy();
    const mems = memoryStore.getMemoriesByCharacter(SELLER, { tags: ["trade"] });
    expect(mems.some((m) => m.content.includes(good.name))).toBe(true);
  });

  it("再买一次 → 累加到 +6（同向累积）", async () => {
    clearAllControlled();
    setControlledBy(BUYER, "player");
    economyStore.setGold(BUYER, 500);
    const good = economyStore.getVendorGoods(SELLER)[0];
    await request(app).post("/api/buy").send({ buyerId: BUYER, npcId: SELLER, goodId: good.goodId, qty: 1 });
    expect(reputationStore.getReputation(SELLER, BUYER)).toBe(6);
  });

  it("主变化失败（钱不够）→ 声望零变化、无新 reputation_changed（同事务原子）", async () => {
    clearAllControlled();
    setControlledBy(BUYER, "player");
    economyStore.setGold(BUYER, 0);
    const repBefore = reputationStore.getReputation(SELLER, BUYER);
    const evBefore = countReputationEvents();
    const good = economyStore.getVendorGoods(SELLER)[0];

    const res = await request(app).post("/api/buy").send({ buyerId: BUYER, npcId: SELLER, goodId: good.goodId, qty: 1 });
    expect(res.status).toBe(409);
    expect(reputationStore.getReputation(SELLER, BUYER)).toBe(repBefore);
    expect(countReputationEvents()).toBe(evBefore);
  });

  it("未被控买家 → 声望零变化（守门在事务前）", async () => {
    clearAllControlled();
    economyStore.setGold(BUYER, 500);
    const repBefore = reputationStore.getReputation(SELLER, BUYER);
    const evBefore = countReputationEvents();
    const good = economyStore.getVendorGoods(SELLER)[0];
    const res = await request(app).post("/api/buy").send({ buyerId: BUYER, npcId: SELLER, goodId: good.goodId, qty: 1 });
    expect(res.status).toBe(409);
    expect(reputationStore.getReputation(SELLER, BUYER)).toBe(repBefore);
    expect(countReputationEvents()).toBe(evBefore);
  });
});

describe("完成委托累积声望（quest_completed → +15）", () => {
  it("完成 fetch 委托：giver→receiver +15 + reputation_changed；既有 quest_completed 事件与给予者记忆不变", async () => {
    expect(fetchQid).toMatch(/^quest_/);
    clearAllControlled();
    setControlledBy(QUEST_RECEIVER, "player");

    const before = reputationStore.getReputation(SELLER, QUEST_RECEIVER);
    expect(before).toBe(0);

    await request(app).post("/api/quest/accept").send({ questId: fetchQid, characterId: QUEST_RECEIVER });
    economyStore.addInventoryItem({ id: generateId(), ownerId: QUEST_RECEIVER, kind: "misc", name: "牧笛", qty: 1, day: 1, tick: 0 });

    const res = await request(app).post("/api/quest/complete").send({ questId: fetchQid, characterId: QUEST_RECEIVER });
    expect(res.status).toBe(200);

    expect(reputationStore.getReputation(SELLER, QUEST_RECEIVER)).toBe(15);

    const ev = getDb().prepare(`SELECT * FROM events WHERE type='reputation_changed' AND actor_id=? AND target_id=?`).get(QUEST_RECEIVER, SELLER) as { data: string } | undefined;
    expect(ev).toBeTruthy();
    expect(JSON.parse(ev!.data)).toMatchObject({ sourceType: "quest_completed", delta: 15, scoreBefore: 0, scoreAfter: 15 });

    // 既有 quest_completed 事件与给予者记忆不变。
    const qc = getDb().prepare(`SELECT * FROM events WHERE type='quest_completed' AND actor_id=?`).get(QUEST_RECEIVER);
    expect(qc).toBeTruthy();
    const mems = memoryStore.getMemoriesByCharacter(SELLER, { tags: ["quest"] });
    expect(mems.some((m) => m.content.includes("帮我完成"))).toBe(true);
  });
});

describe("applyReputationForEvent 纯映射边界（不发噪声）", () => {
  it("delta=0 的事件类型 → 不写、返回 null", () => {
    const t = appContext.worldManager.getCurrentTime();
    const r = applyReputationForEvent({ holderId: "h1", towardId: "t1", eventType: "dialogue", gameTime: t });
    expect(r).toBeNull();
    expect(reputationStore.getReputation("h1", "t1")).toBe(0);
  });

  it("holder===toward → 不计声望", () => {
    const t = appContext.worldManager.getCurrentTime();
    const r = applyReputationForEvent({ holderId: "same", towardId: "same", eventType: "quest_completed", gameTime: t });
    expect(r).toBeNull();
  });
});
