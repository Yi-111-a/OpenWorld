import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { initDatabase, closeDb } from "../server/src/store/db.js";
import * as store from "../server/src/store/economy-store.js";

// WX-ECON-REQ-001/002/004 / WX-ECON-TEST-001 —— 钱包/物品库/商贩存量持久层行为。

beforeAll(() => {
  initDatabase(":memory:");
});
afterAll(() => {
  closeDb();
});

describe("钱包", () => {
  it("seed 只在缺省时播种；set 覆盖；钱不为负", () => {
    store.seedWallet("c1", 100);
    expect(store.getGold("c1")).toBe(100);
    store.seedWallet("c1", 999); // 已存在 → 不覆盖
    expect(store.getGold("c1")).toBe(100);
    store.setGold("c1", 42);
    expect(store.getGold("c1")).toBe(42);
    store.setGold("c1", -5); // 截断到 0
    expect(store.getGold("c1")).toBe(0);
    expect(store.getGold("unknown")).toBe(0);
  });
});

describe("物品库", () => {
  it("加入：同名同 kind 合并数量、占一槽；不同物各占一槽", () => {
    store.addInventoryItem({ id: "i1", ownerId: "c2", kind: "consumable", name: "炊饼", qty: 1 });
    store.addInventoryItem({ id: "i2", ownerId: "c2", kind: "consumable", name: "炊饼", qty: 2 });
    store.addInventoryItem({ id: "i3", ownerId: "c2", kind: "treasure", name: "铜镜", qty: 1 });
    const inv = store.getInventory("c2");
    expect(inv).toHaveLength(2); // 炊饼合并 + 铜镜
    const bing = inv.find((i) => i.name === "炊饼")!;
    expect(bing.qty).toBe(3);
    expect(store.getInventorySlotCount("c2")).toBe(2);
  });

  it("移除：扣数量到 0 删条；不足则失败", () => {
    expect(store.removeInventoryItem("c2", "炊饼", "consumable", 1)).toBe(true);
    expect(store.getInventory("c2").find((i) => i.name === "炊饼")!.qty).toBe(2);
    expect(store.removeInventoryItem("c2", "炊饼", "consumable", 99)).toBe(false); // 不足
    expect(store.removeInventoryItem("c2", "铜镜", "treasure", 1)).toBe(true);
    expect(store.getInventory("c2").find((i) => i.name === "铜镜")).toBeUndefined();
    expect(store.getInventorySlotCount("c2")).toBe(1);
  });
});

describe("商贩存量", () => {
  it("seed 幂等；读货；改某货数量", () => {
    const goods = [
      { goodId: "g1", name: "细绸", kind: "treasure", unitPrice: 20, qty: 3 },
      { goodId: "g2", name: "茶饼", kind: "consumable", unitPrice: 8, qty: 5 },
    ];
    store.seedVendor("npc1", "绸缎商贾", goods);
    store.seedVendor("npc1", "改不了", [{ goodId: "g9", name: "x", kind: "tool", unitPrice: 1, qty: 1 }]); // 已有货 → 不动
    expect(store.hasVendor("npc1")).toBe(true);
    expect(store.getVendorOccupation("npc1")).toBe("绸缎商贾");
    expect(store.getVendorGoods("npc1")).toHaveLength(2);
    store.setVendorGoodQty("npc1", "g1", 1);
    expect(store.getVendorGoods("npc1").find((g) => g.goodId === "g1")!.qty).toBe(1);
    expect(store.hasVendor("nobody")).toBe(false);
  });
});
