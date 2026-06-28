import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { initDatabase, closeDb, getDb } from "../server/src/store/db.js";
import { reloadConfigs } from "../server/src/utils/config-loader.js";
import { __resetControlColumnCacheForTests, setControlledBy, clearAllControlled } from "../server/src/store/character-state-store.js";
import * as economyStore from "../server/src/store/economy-store.js";
import * as needsStore from "../server/src/store/needs-store.js";
import { WorldManager } from "../server/src/core/world-manager.js";
import { CharacterManager } from "../server/src/core/character-manager.js";
import { appContext } from "../server/src/services/app-context.js";
import { seedEconomy } from "../server/src/services/economy-seed.js";
import needsRouter from "../server/src/api/routes/needs.js";
import { designMultiMapWorld } from "../orchestrator/src/multi-map-designer.mjs";
import { writeMultiMapWorld } from "../generators/map/src/multi-map-runner.mjs";

// WX-NEED-REQ-002/003 / WX-NEED-TEST-002 —— 被控者用物品恢复数值：
// 食物 +体力 / 药 +生命 / 扣物品 / 事件 / 不可用·未持有·未被控 被拒 / 重启恢复。

let app: express.Express;
let worldDir: string;
let dbFile: string;
const HERO = "npc_main_street_0";

function buildRuntime() {
  __resetControlColumnCacheForTests();
  reloadConfigs();
  const wm = new WorldManager();
  wm.initialize(worldDir);
  const cm = new CharacterManager(wm);
  cm.initialize();
  seedEconomy(cm.getAllProfiles(), worldDir, 0);
  appContext.worldManager = wm;
  appContext.characterManager = cm;
}

beforeAll(async () => {
  worldDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-needs-"));
  dbFile = path.join(worldDir, "state.db");
  await writeMultiMapWorld(await designMultiMapWorld("宋朝汴京：主街连衙门"), worldDir);
  initDatabase(dbFile);
  buildRuntime();

  // 给主角一些物品 + 把数值压到 50/50 便于观察恢复。
  economyStore.addInventoryItem({ id: "it-food", ownerId: HERO, kind: "consumable", name: "炊饼", qty: 1 });
  economyStore.addInventoryItem({ id: "it-med", ownerId: HERO, kind: "consumable", name: "草药", qty: 1 });
  economyStore.addInventoryItem({ id: "it-tool", ownerId: HERO, kind: "tool", name: "青瓷碗", qty: 1 });
  needsStore.setNeeds(HERO, 50, 50, 0);

  app = express();
  app.use(express.json());
  app.use("/api", needsRouter);
});

afterAll(() => {
  closeDb();
  try {
    fs.rmSync(worldDir, { recursive: true, force: true });
  } catch {
    // best effort
  }
});

describe("GET /api/needs", () => {
  it("返回结算后的 hp/stamina", async () => {
    const res = await request(app).get(`/api/needs/${HERO}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ hp: 50, stamina: 50, max: 100 });
  });
});

describe("POST /api/use-item（被控者）", () => {
  it("吃食物 → +体力、扣物品、记事件", async () => {
    clearAllControlled();
    setControlledBy(HERO, "player");
    const res = await request(app).post("/api/use-item").send({ characterId: HERO, itemName: "炊饼", itemKind: "consumable" });
    expect(res.status).toBe(200);
    expect(res.body.needs.stamina).toBe(70); // 50 + 20
    expect(res.body.needs.hp).toBe(50);
    expect(economyStore.getInventory(HERO).some((i) => i.name === "炊饼")).toBe(false);
    const ev = getDb().prepare(`SELECT * FROM events WHERE type='item_used' AND actor_id=?`).get(HERO) as { data: string } | undefined;
    expect(ev).toBeTruthy();
  });

  it("服药 → +生命", async () => {
    const res = await request(app).post("/api/use-item").send({ characterId: HERO, itemName: "草药", itemKind: "consumable" });
    expect(res.status).toBe(200);
    expect(res.body.needs.hp).toBe(75); // 50 + 25
  });

  it("不可用物品（工具）→ 409 not_usable，仍持有", async () => {
    const res = await request(app).post("/api/use-item").send({ characterId: HERO, itemName: "青瓷碗", itemKind: "tool" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("not_usable");
    expect(economyStore.getInventory(HERO).some((i) => i.name === "青瓷碗")).toBe(true);
  });

  it("未持有 → 409 not_owned", async () => {
    const res = await request(app).post("/api/use-item").send({ characterId: HERO, itemName: "不存在", itemKind: "consumable" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("not_owned");
  });

  it("未被控 → 409", async () => {
    clearAllControlled();
    const res = await request(app).post("/api/use-item").send({ characterId: HERO, itemName: "青瓷碗", itemKind: "tool" });
    expect(res.status).toBe(409);
  });
});

describe("重启恢复（WX-NEED-REQ-001）", () => {
  it("关库重开后 hp/stamina 保持（再播种不覆盖）", () => {
    const before = needsStore.getNeedsRow(HERO);
    closeDb();
    initDatabase(dbFile);
    buildRuntime();
    expect(needsStore.getNeedsRow(HERO)).toEqual(before); // {hp:75, stamina:70, updatedTick:0}
  });
});
