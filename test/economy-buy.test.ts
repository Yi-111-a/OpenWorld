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
import { WorldManager } from "../server/src/core/world-manager.js";
import { CharacterManager } from "../server/src/core/character-manager.js";
import { appContext } from "../server/src/services/app-context.js";
import { seedEconomy } from "../server/src/services/economy-seed.js";
import economyRouter from "../server/src/api/routes/economy.js";
import { designMultiMapWorld } from "../orchestrator/src/multi-map-designer.mjs";
import { writeMultiMapWorld } from "../generators/map/src/multi-map-runner.mjs";

// WX-ECON-REQ-005/007 / WX-ECON-TEST-005 —— 被控买家向 NPC 购买：
// 钱包/卖家钱/货存/库存四处一致变化 + 事件落库 + NPC 记忆 + 非法被拒 + 重启恢复。

let app: express.Express;
let worldDir: string;
let dbFile: string;
const BUYER = "npc_main_street_0";
const SELLER = "npc_main_street_1";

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
  worldDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-econ-"));
  dbFile = path.join(worldDir, "state.db");
  const design = await designMultiMapWorld("宋朝汴京：主街连衙门");
  await writeMultiMapWorld(design, worldDir);

  initDatabase(dbFile);
  buildRuntime();

  app = express();
  app.use(express.json());
  app.use("/api", economyRouter);
});

afterAll(() => {
  closeDb();
  try {
    fs.rmSync(worldDir, { recursive: true, force: true });
  } catch {
    // best effort
  }
});

describe("vendors.json 已附加并播种", () => {
  it("卖家有商铺，买家有起始金币", () => {
    expect(economyStore.hasVendor(SELLER)).toBe(true);
    expect(economyStore.getVendorGoods(SELLER).length).toBeGreaterThan(0);
    expect(economyStore.getGold(BUYER)).toBeGreaterThan(0);
  });
});

describe("POST /api/buy（被控买家）", () => {
  it("合法购买：四处状态一致变化 + 事件 + NPC 记忆", async () => {
    clearAllControlled();
    setControlledBy(BUYER, "player");

    const good = economyStore.getVendorGoods(SELLER)[0];
    const buyerGold0 = economyStore.getGold(BUYER);
    const sellerGold0 = economyStore.getGold(SELLER);
    const stock0 = good.qty;
    const invCount0 = economyStore.getInventorySlotCount(BUYER);

    const res = await request(app).post("/api/buy").send({ buyerId: BUYER, npcId: SELLER, goodId: good.goodId, qty: 1 });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);

    // 买家金币 -单价、卖家金币 +单价、货存 -1、买家库存 +1。
    expect(economyStore.getGold(BUYER)).toBe(buyerGold0 - good.unitPrice);
    expect(economyStore.getGold(SELLER)).toBe(sellerGold0 + good.unitPrice);
    expect(economyStore.getVendorGoods(SELLER).find((g) => g.goodId === good.goodId)!.qty).toBe(stock0 - 1);
    expect(economyStore.getInventorySlotCount(BUYER)).toBe(invCount0 + 1);
    expect(economyStore.getInventory(BUYER).some((i) => i.name === good.name)).toBe(true);

    // 事件落库。
    const evRow = getDb().prepare(`SELECT * FROM events WHERE type = 'npc_goods_sold' AND actor_id = ?`).get(BUYER) as { target_id: string } | undefined;
    expect(evRow?.target_id).toBe(SELLER);

    // 卖家记忆里有这笔买卖。
    const mems = memoryStore.getMemoriesByCharacter(SELLER, { tags: ["trade"] });
    expect(mems.some((m) => m.content.includes(good.name))).toBe(true);
  });

  it("钱不够 → 409 insufficient_gold 且状态不变", async () => {
    clearAllControlled();
    setControlledBy(BUYER, "player");
    economyStore.setGold(BUYER, 0);
    const good = economyStore.getVendorGoods(SELLER)[0];
    const stockBefore = good.qty;
    const res = await request(app).post("/api/buy").send({ buyerId: BUYER, npcId: SELLER, goodId: good.goodId, qty: 1 });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("insufficient_gold");
    expect(economyStore.getVendorGoods(SELLER).find((g) => g.goodId === good.goodId)!.qty).toBe(stockBefore);
  });

  it("未被控买家 → 409 且状态不变", async () => {
    clearAllControlled();
    economyStore.setGold(BUYER, 500);
    const good = economyStore.getVendorGoods(SELLER)[0];
    const stockBefore = good.qty;
    const res = await request(app).post("/api/buy").send({ buyerId: BUYER, npcId: SELLER, goodId: good.goodId, qty: 1 });
    expect(res.status).toBe(409);
    expect(economyStore.getVendorGoods(SELLER).find((g) => g.goodId === good.goodId)!.qty).toBe(stockBefore);
  });

  it("未知角色 → 404", async () => {
    const res = await request(app).post("/api/buy").send({ buyerId: "nobody", npcId: SELLER, goodId: "x" });
    expect(res.status).toBe(404);
  });
});

describe("重启恢复（WX-ECON-REQ-007）", () => {
  it("关库重开后钱包/库存/货存保持一致（再播种不覆盖）", () => {
    // 记录重启前。
    const buyerGold = economyStore.getGold(BUYER);
    const sellerGold = economyStore.getGold(SELLER);
    const inv = economyStore.getInventory(BUYER).map((i) => `${i.name}:${i.qty}`).sort();
    const stock = economyStore.getVendorGoods(SELLER).map((g) => `${g.goodId}:${g.qty}`).sort();

    // 重启：关库 → 重开同一文件 → 重建运行时（含再次 seedEconomy）。
    closeDb();
    initDatabase(dbFile);
    buildRuntime();

    expect(economyStore.getGold(BUYER)).toBe(buyerGold);
    expect(economyStore.getGold(SELLER)).toBe(sellerGold);
    expect(economyStore.getInventory(BUYER).map((i) => `${i.name}:${i.qty}`).sort()).toEqual(inv);
    expect(economyStore.getVendorGoods(SELLER).map((g) => `${g.goodId}:${g.qty}`).sort()).toEqual(stock);
  });
});
