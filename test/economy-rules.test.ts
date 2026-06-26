import { describe, it, expect } from "vitest";
import { resolveBuy, resolveSell, type ResolveBuyParams } from "../server/src/core/economy.js";

// WX-ECON-REQ-005/008 / WX-ECON-TEST-007（纯规则）——
// resolveBuy/resolveSell 的校验顺序、边界与"失败零变化"。纯函数、无 IO。

function baseBuy(overrides: Partial<ResolveBuyParams> = {}): ResolveBuyParams {
  return {
    buyer: { id: "buyer", mapId: "m1", location: "main_area", pos: { x: 100, y: 100 }, gold: 50, slotCount: 0, slots: 12 },
    seller: { id: "npc", mapId: "m1", location: "main_area", pos: { x: 110, y: 100 } },
    goods: [{ goodId: "g1", name: "炊饼", kind: "consumable", unitPrice: 5, qty: 4 }],
    goodId: "g1",
    qty: 1,
    interactRadiusPx: 96,
    ...overrides,
  };
}

describe("resolveBuy", () => {
  it("合法购买：金币/货存正确结算", () => {
    const r = resolveBuy(baseBuy({ qty: 2 }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.totalPrice).toBe(10);
    expect(r.goldBefore).toBe(50);
    expect(r.goldAfter).toBe(40);
    expect(r.sellerGoldDelta).toBe(10);
    expect(r.vendorQtyAfter).toBe(2);
    expect(r.name).toBe("炊饼");
  });

  it("数量非正整数 → bad_request", () => {
    expect(resolveBuy(baseBuy({ qty: 0 }))).toMatchObject({ ok: false, code: "bad_request" });
    expect(resolveBuy(baseBuy({ qty: 1.5 }))).toMatchObject({ ok: false, code: "bad_request" });
  });

  it("不同图 → cross_map", () => {
    const r = resolveBuy(baseBuy({ seller: { id: "npc", mapId: "m2", location: "main_area", pos: { x: 110, y: 100 } } }));
    expect(r).toMatchObject({ ok: false, code: "cross_map" });
  });

  it("同图不同区域但在半径内 → 允许（按距离判近邻，不按区域）", () => {
    const r = resolveBuy(baseBuy({ seller: { id: "npc", mapId: "m1", location: "yamen", pos: { x: 110, y: 100 } } }));
    expect(r.ok).toBe(true);
  });

  it("同图像素距离超半径 → out_of_range", () => {
    const r = resolveBuy(baseBuy({ seller: { id: "npc", mapId: "m1", location: "main_area", pos: { x: 1000, y: 1000 } } }));
    expect(r).toMatchObject({ ok: false, code: "out_of_range" });
  });

  it("卖方缺坐标时跳过半径校验（同处即可）", () => {
    const r = resolveBuy(baseBuy({ seller: { id: "npc", mapId: "m1", location: "main_area", pos: null } }));
    expect(r.ok).toBe(true);
  });

  it("无此货 → not_found", () => {
    expect(resolveBuy(baseBuy({ goodId: "nope" }))).toMatchObject({ ok: false, code: "not_found" });
  });

  it("库存不足 → insufficient_stock", () => {
    expect(resolveBuy(baseBuy({ qty: 99 }))).toMatchObject({ ok: false, code: "insufficient_stock" });
  });

  it("金币不足 → insufficient_gold", () => {
    const r = resolveBuy(baseBuy({ buyer: { id: "b", mapId: "m1", location: "main_area", pos: { x: 100, y: 100 }, gold: 3, slotCount: 0, slots: 12 } }));
    expect(r).toMatchObject({ ok: false, code: "insufficient_gold" });
  });

  it("背包已满 → inventory_full", () => {
    const r = resolveBuy(baseBuy({ buyer: { id: "b", mapId: "m1", location: "main_area", pos: { x: 100, y: 100 }, gold: 50, slotCount: 12, slots: 12 } }));
    expect(r).toMatchObject({ ok: false, code: "inventory_full" });
  });

  it("校验顺序：跨图优先于库存/金币（先报 cross_map）", () => {
    const r = resolveBuy(baseBuy({
      seller: { id: "npc", mapId: "m2", location: "main_area", pos: null },
      qty: 999,
      buyer: { id: "b", mapId: "m1", location: "main_area", pos: null, gold: 0, slotCount: 0, slots: 12 },
    }));
    expect(r).toMatchObject({ ok: false, code: "cross_map" });
  });
});

describe("resolveSell", () => {
  const base = {
    seller: { id: "p", mapId: "m1", location: "main_area", pos: { x: 100, y: 100 }, gold: 10 },
    buyerNpc: { id: "npc", mapId: "m1", location: "main_area", pos: { x: 110, y: 100 }, gold: 100 },
    itemName: "铜镜",
    itemKind: "treasure",
    ownedQty: 2,
    qty: 1,
    unitPrice: 3,
    interactRadiusPx: 96,
  };

  it("合法出售：玩家得钱、NPC 付钱", () => {
    const r = resolveSell({ ...base, qty: 2 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.totalPrice).toBe(6);
    expect(r.sellerGoldAfter).toBe(16);
    expect(r.npcGoldAfter).toBe(94);
  });

  it("持有不足 → insufficient_items", () => {
    expect(resolveSell({ ...base, qty: 5 })).toMatchObject({ ok: false, code: "insufficient_items" });
  });

  it("不同图 → cross_map", () => {
    expect(resolveSell({ ...base, buyerNpc: { ...base.buyerNpc, mapId: "m2" } })).toMatchObject({ ok: false, code: "cross_map" });
  });
});
