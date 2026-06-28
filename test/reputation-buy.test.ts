import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { initDatabase, closeDb } from "../server/src/store/db.js";
import { reloadConfigs } from "../server/src/utils/config-loader.js";
import {
  __resetControlColumnCacheForTests,
  setControlledBy,
  clearAllControlled,
} from "../server/src/store/character-state-store.js";
import * as economyStore from "../server/src/store/economy-store.js";
import * as reputationStore from "../server/src/store/reputation-store.js";
import { WorldManager } from "../server/src/core/world-manager.js";
import { CharacterManager } from "../server/src/core/character-manager.js";
import { appContext } from "../server/src/services/app-context.js";
import { seedEconomy } from "../server/src/services/economy-seed.js";
import { adjustUnitPrice } from "../server/src/core/reputation.js";
import economyRouter from "../server/src/api/routes/economy.js";
import { designMultiMapWorld } from "../orchestrator/src/multi-map-designer.mjs";
import { writeMultiMapWorld } from "../generators/map/src/multi-map-runner.mjs";

// WX-REP-REQ-004 / WX-REP-AC-004 — 声望调价：score=0 同 Phase 3；friendly 折扣 / wary 加价；
// vendor 端点回 reputation + effectiveUnitPrice；调价不绕过既有校验。

let app: express.Express;
let worldDir: string;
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
  worldDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-rep-buy-"));
  const design = await designMultiMapWorld("宋朝汴京：主街连衙门");
  await writeMultiMapWorld(design, worldDir);
  initDatabase(path.join(worldDir, "state.db"));
  buildRuntime();
  app = express();
  app.use(express.json());
  app.use("/api", economyRouter);
});

afterAll(() => {
  closeDb();
  try { fs.rmSync(worldDir, { recursive: true, force: true }); } catch { /* best effort */ }
});

beforeEach(() => {
  clearAllControlled();
  reputationStore.setReputation(SELLER, BUYER, 0);
  economyStore.setGold(BUYER, 1000);
});

describe("声望调价（端点前后对照）", () => {
  it("score=0：实收基准价（Phase 3 行为不变）", async () => {
    setControlledBy(BUYER, "player");
    const good = economyStore.getVendorGoods(SELLER)[0];
    const gold0 = economyStore.getGold(BUYER);
    const res = await request(app).post("/api/buy").send({ buyerId: BUYER, npcId: SELLER, goodId: good.goodId, qty: 1 });
    expect(res.status).toBe(200);
    expect(economyStore.getGold(BUYER)).toBe(gold0 - good.unitPrice); // 恰好基准价
  });

  it("friendly（+40）：实收单价 < 基准价，按实收价扣减", async () => {
    setControlledBy(BUYER, "player");
    reputationStore.setReputation(SELLER, BUYER, 40);
    const good = economyStore.getVendorGoods(SELLER)[0];
    const expected = adjustUnitPrice(good.unitPrice, 40);
    expect(expected).toBeLessThan(good.unitPrice);
    const gold0 = economyStore.getGold(BUYER);
    const res = await request(app).post("/api/buy").send({ buyerId: BUYER, npcId: SELLER, goodId: good.goodId, qty: 1 });
    expect(res.status).toBe(200);
    expect(economyStore.getGold(BUYER)).toBe(gold0 - expected);
  });

  it("wary（-40）：实收单价 > 基准价", async () => {
    setControlledBy(BUYER, "player");
    reputationStore.setReputation(SELLER, BUYER, -40);
    const good = economyStore.getVendorGoods(SELLER)[0];
    const expected = adjustUnitPrice(good.unitPrice, -40);
    expect(expected).toBeGreaterThan(good.unitPrice);
    const gold0 = economyStore.getGold(BUYER);
    const res = await request(app).post("/api/buy").send({ buyerId: BUYER, npcId: SELLER, goodId: good.goodId, qty: 1 });
    expect(res.status).toBe(200);
    expect(economyStore.getGold(BUYER)).toBe(gold0 - expected);
  });
});

describe("GET /api/vendor 回 reputation + effectiveUnitPrice", () => {
  it("friendly buyer：reputation.tier=friendly，货物 effectiveUnitPrice<basePrice", async () => {
    reputationStore.setReputation(SELLER, BUYER, 40);
    const res = await request(app).get(`/api/vendor/${SELLER}?buyerId=${BUYER}`);
    expect(res.status).toBe(200);
    expect(res.body.reputation).toMatchObject({ score: 40, tier: "friendly", label: "友好" });
    for (const g of res.body.goods) {
      expect(g.effectiveUnitPrice).toBe(adjustUnitPrice(g.basePrice, 40));
      expect(g.effectiveUnitPrice).toBeLessThanOrEqual(g.basePrice);
    }
  });

  it("无 buyerId：reputation=null、不报错（向后兼容）", async () => {
    const res = await request(app).get(`/api/vendor/${SELLER}`);
    expect(res.status).toBe(200);
    expect(res.body.reputation).toBeNull();
  });
});

describe("调价不绕过既有校验", () => {
  it("未被控买家即使 friendly 也被拒（409），状态不变", async () => {
    reputationStore.setReputation(SELLER, BUYER, 60);
    const good = economyStore.getVendorGoods(SELLER)[0];
    const stock0 = good.qty;
    const res = await request(app).post("/api/buy").send({ buyerId: BUYER, npcId: SELLER, goodId: good.goodId, qty: 1 });
    expect(res.status).toBe(409);
    expect(economyStore.getVendorGoods(SELLER).find((g) => g.goodId === good.goodId)!.qty).toBe(stock0);
  });
});
