// test/economy-relationship-price.test.ts
// WX-ECON-REQ-012 (spec/023 §3) — 仇人加价接线：relationshipPriceModifier 叠加声望调价 factor。
// Spec: spec/023-living-town-director.md.

import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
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
import * as relationshipStore from "../server/src/store/relationship-store.js";
import { WorldManager } from "../server/src/core/world-manager.js";
import { CharacterManager } from "../server/src/core/character-manager.js";
import { appContext } from "../server/src/services/app-context.js";
import { seedEconomy } from "../server/src/services/economy-seed.js";
import economyRouter from "../server/src/api/routes/economy.js";
import { resolveBuy, type ResolveBuyParams } from "../server/src/core/economy.js";
import { priceModifier } from "../server/src/core/relationship.js";
import { designMultiMapWorld } from "../orchestrator/src/multi-map-designer.mjs";
import { writeMultiMapWorld } from "../generators/map/src/multi-map-runner.mjs";

function baseBuy(overrides: Partial<ResolveBuyParams> = {}): ResolveBuyParams {
  return {
    buyer: { id: "buyer", mapId: "m1", location: "main_area", pos: { x: 100, y: 100 }, gold: 500, slotCount: 0, slots: 12 },
    seller: { id: "npc", mapId: "m1", location: "main_area", pos: { x: 110, y: 100 } },
    goods: [{ goodId: "g1", name: "炊饼", kind: "consumable", unitPrice: 100, qty: 4 }],
    goodId: "g1",
    qty: 1,
    interactRadiusPx: 96,
    ...overrides,
  };
}

describe("resolveBuy — relationshipPriceModifier（纯函数）", () => {
  it("缺省 → effectiveUnitPrice 与不传该参数时完全相同（现状回归）", () => {
    const withDefault = resolveBuy(baseBuy());
    const withoutParam = resolveBuy(baseBuy({ relationshipPriceModifier: undefined }));
    expect(withDefault).toEqual(withoutParam);
  });

  it("relationshipPriceModifier=0 → 单价不变", () => {
    const r = resolveBuy(baseBuy({ relationshipPriceModifier: 0 }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.unitPrice).toBe(100);
  });

  it("relationshipPriceModifier=0.3（仇人）→ 单价 = round(声望调价后单价 * 1.3)", () => {
    // reputationScore=0 → 声望调价后仍是 basePrice (100)；仇人加价后 130。
    const r = resolveBuy(baseBuy({ reputationScore: 0, relationshipPriceModifier: 0.3 }));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.unitPrice).toBe(130);
      expect(r.basePrice).toBe(100);
      expect(r.totalPrice).toBe(130);
    }
  });

  it("priceModifier('仇人') 与 resolveBuy 组合：叠加在声望 factor 之上", () => {
    const relMod = priceModifier("仇人");
    expect(relMod).toBe(0.3);
    // reputationScore=25 (friendly) → factor = 1 - 25*0.004 = 0.9 → 90；仇人加价 → round(90*1.3)=117.
    const r = resolveBuy(baseBuy({ reputationScore: 25, relationshipPriceModifier: relMod }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.unitPrice).toBe(117);
  });

  it("非仇人标签 → priceModifier 恒 0，价格不受影响", () => {
    for (const label of ["陌生人", "熟人", "朋友", "恋人", "superior"]) {
      expect(priceModifier(label)).toBe(0);
    }
  });

  it("购买失败路径（如金额不足）不受 relationshipPriceModifier 影响校验顺序", () => {
    const r = resolveBuy(
      baseBuy({
        buyer: { id: "buyer", mapId: "m1", location: "main_area", pos: { x: 100, y: 100 }, gold: 1, slotCount: 0, slots: 12 },
        relationshipPriceModifier: 0.3,
      }),
    );
    expect(r).toMatchObject({ ok: false, code: "insufficient_gold" });
  });
});

// ---------------------------------------------------------------------------
// 端到端：POST /api/buy 叠加关系加价（玩家路径，不受 WX_AGENT_BRAIN 门控）。
// 镜像 test/economy-buy.test.ts 的既有引导模式（真实 designMultiMapWorld + writeMultiMapWorld +
// seedEconomy，保证 vendor 货物真实存在）。
// ---------------------------------------------------------------------------
describe("POST /api/buy — 仇人关系加价端到端", () => {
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
    worldDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-econ-relprice-"));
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

  afterEach(() => {
    delete process.env.WX_AGENT_BRAIN;
  });

  function lastSaleEvent(): { unitPrice: number; totalPrice: number } {
    const row = getDb()
      .prepare(`SELECT data FROM events WHERE type='npc_goods_sold' AND actor_id=? ORDER BY rowid DESC LIMIT 1`)
      .get(BUYER) as { data: string };
    return JSON.parse(row.data);
  }

  it("买家向仇人 NPC 购买 → 单价比同条件非仇人关系高 30%（误差 ≤1 gold/单位），商铺预览价一致", async () => {
    clearAllControlled();
    setControlledBy(BUYER, "player");
    economyStore.setGold(BUYER, 1_000_000);
    relationshipStore.setLabel(SELLER, BUYER, "陌生人");

    const good = economyStore.getVendorGoods(SELLER)[0];
    expect(good).toBeTruthy();

    // Baseline (陌生人, no relationship row) purchase — read the actual charged unitPrice from
    // the npc_goods_sold event (the response body doesn't echo it directly).
    const before = await request(app)
      .post("/api/buy")
      .send({ buyerId: BUYER, npcId: SELLER, goodId: good.goodId, qty: 1 });
    expect(before.status).toBe(200);
    const baselineUnitPrice = lastSaleEvent().unitPrice;

    // Vendor preview (GET /api/vendor) should match the baseline charged price.
    const previewBefore = await request(app).get(`/api/vendor/${SELLER}?buyerId=${BUYER}`);
    const previewGoodBefore = previewBefore.body.goods.find((g: any) => g.goodId === good.goodId);
    expect(previewGoodBefore.effectiveUnitPrice).toBe(baselineUnitPrice);

    // Mark the seller as the buyer's 仇人, then buy again (fresh restock so qty doesn't block us).
    economyStore.setVendorGoodQty(SELLER, good.goodId, 100);
    relationshipStore.setLabel(SELLER, BUYER, "仇人");

    const after = await request(app)
      .post("/api/buy")
      .send({ buyerId: BUYER, npcId: SELLER, goodId: good.goodId, qty: 1 });
    expect(after.status).toBe(200);
    const enemyUnitPrice = lastSaleEvent().unitPrice;

    expect(enemyUnitPrice).toBeGreaterThan(baselineUnitPrice);
    const expected = Math.round(baselineUnitPrice * 1.3);
    expect(Math.abs(enemyUnitPrice - expected)).toBeLessThanOrEqual(1);

    // Vendor preview should also reflect the enemy markup (consistency: preview == charged).
    const previewAfter = await request(app).get(`/api/vendor/${SELLER}?buyerId=${BUYER}`);
    const previewGoodAfter = previewAfter.body.goods.find((g: any) => g.goodId === good.goodId);
    expect(previewGoodAfter.effectiveUnitPrice).toBe(enemyUnitPrice);
  });

  it("门控关（WX_AGENT_BRAIN 未设置）：玩家向仇人 NPC 购买依然涨价（关系定价不受该门控约束）", async () => {
    delete process.env.WX_AGENT_BRAIN;
    clearAllControlled();
    setControlledBy(BUYER, "player");
    economyStore.setGold(BUYER, 1_000_000);

    const good = economyStore.getVendorGoods(SELLER)[0];
    economyStore.setVendorGoodQty(SELLER, good.goodId, 100);
    relationshipStore.setLabel(SELLER, BUYER, "仇人");

    const res = await request(app)
      .post("/api/buy")
      .send({ buyerId: BUYER, npcId: SELLER, goodId: good.goodId, qty: 1 });
    expect(res.status).toBe(200);

    const row = getDb()
      .prepare(`SELECT data FROM events WHERE type='npc_goods_sold' AND actor_id=? ORDER BY rowid DESC LIMIT 1`)
      .get(BUYER) as { data: string };
    const data = JSON.parse(row.data);
    // unitPrice should be MORE than the good's raw basePrice on file (markup applied).
    expect(data.unitPrice).toBeGreaterThan(good.unitPrice);
  });

  it("非仇人（清除标签回陌生人）→ 价格恢复基准", async () => {
    clearAllControlled();
    setControlledBy(BUYER, "player");
    economyStore.setGold(BUYER, 1_000_000);
    relationshipStore.setLabel(SELLER, BUYER, "陌生人");

    const good = economyStore.getVendorGoods(SELLER)[0];
    economyStore.setVendorGoodQty(SELLER, good.goodId, 100);

    const res = await request(app)
      .post("/api/buy")
      .send({ buyerId: BUYER, npcId: SELLER, goodId: good.goodId, qty: 1 });
    expect(res.status).toBe(200);

    const row = getDb()
      .prepare(`SELECT data FROM events WHERE type='npc_goods_sold' AND actor_id=? ORDER BY rowid DESC LIMIT 1`)
      .get(BUYER) as { data: string };
    const data = JSON.parse(row.data);
    expect(data.unitPrice).toBe(good.unitPrice);
  });
});
