import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { initDatabase, closeDb, getDb } from "../server/src/store/db.js";
import * as store from "../server/src/store/economy-store.js";
import { resolveRestock } from "../server/src/core/economy.js";
import { stepVendorRestock } from "../server/src/services/vendor-restock.js";
import type { GameTime } from "../server/src/types/index.js";

// WX-ECON-REQ-009 / AC-ECON-009 —— 商贩按游戏日回补已售存量 + vendor_restocked 事件 + 重启恢复。
// 直接调用 stepVendorRestock（simulateTick 在 didAdvanceDay 时调用的同一函数）代表"跨一个游戏日边界"。

const NPC = "npc_vendor_1";
const OTHER = "npc_vendor_2";
const G1 = "g1";
const G2 = "g2";

function goods() {
  return [
    { goodId: G1, name: "细绸", kind: "treasure", unitPrice: 20, qty: 5 },
    { goodId: G2, name: "茶饼", kind: "consumable", unitPrice: 8, qty: 3 },
  ];
}

function qtyOf(npcId: string, goodId: string): number {
  return store.getVendorGoods(npcId).find((g) => g.goodId === goodId)!.qty;
}

function restockEventsFor(npcId: string, goodId: string): Array<{ qtyBefore: number; qtyAfter: number }> {
  const rows = getDb()
    .prepare(`SELECT data FROM events WHERE type='vendor_restocked' AND actor_id=? ORDER BY rowid`)
    .all(npcId) as Array<{ data: string }>;
  return rows
    .map((r) => JSON.parse(r.data) as { goodId: string; qtyBefore: number; qtyAfter: number })
    .filter((d) => d.goodId === goodId);
}

let dayCounter: number;
function crossDay(): GameTime {
  dayCounter += 1;
  return { day: dayCounter, tick: 0 };
}

beforeEach(() => {
  initDatabase(":memory:");
  store.__resetSeedQtyCacheForTests();
  dayCounter = 1;
  store.seedVendor(NPC, "绸缎商贾", goods());
  store.seedVendor(OTHER, "茶商", goods());
});

afterEach(() => {
  closeDb();
});

describe("resolveRestock 纯规则（WX-ECON-REQ-009）", () => {
  it("current < seed → +1 钳 ≤ seed；>= seed → 无动作；seed 缺省 → 无动作", () => {
    expect(resolveRestock(3, 5)).toBe(4);
    expect(resolveRestock(4, 5)).toBe(5);
    expect(resolveRestock(5, 5)).toBe(5); // 已满不超
    expect(resolveRestock(6, 5)).toBe(6); // 超出也不下调
    expect(resolveRestock(0, 5)).toBe(1);
    expect(resolveRestock(2, null)).toBe(2); // 未回填 → 不补
    expect(resolveRestock(2, undefined)).toBe(2);
    expect(resolveRestock(2, -1)).toBe(2); // 异常 seed → 不补
  });
});

describe("AC-ECON-009 逐条", () => {
  it("买走 2 件 → 跨 1 日 → qty+1+事件；再跨日回到 seed；满补后再跨日零事件", () => {
    // 模拟卖出 2 件（seed=5 → qty=3）。
    store.setVendorGoodQty(NPC, G1, 3);
    expect(qtyOf(NPC, G1)).toBe(3);

    // 跨 1 游戏日 → +1 = 4，落 1 条事件（qtyBefore=3, qtyAfter=4）。
    stepVendorRestock(crossDay());
    expect(qtyOf(NPC, G1)).toBe(4);
    let evs = restockEventsFor(NPC, G1);
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({ qtyBefore: 3, qtyAfter: 4 });

    // 再跨 1 日 → +1 = 5（回到 seed），第 2 条事件。
    stepVendorRestock(crossDay());
    expect(qtyOf(NPC, G1)).toBe(5);
    evs = restockEventsFor(NPC, G1);
    expect(evs).toHaveLength(2);
    expect(evs[1]).toMatchObject({ qtyBefore: 4, qtyAfter: 5 });

    // 满补后再跨日 → 零事件、零变化。
    stepVendorRestock(crossDay());
    expect(qtyOf(NPC, G1)).toBe(5);
    expect(restockEventsFor(NPC, G1)).toHaveLength(2); // 未新增
  });

  it("未发生购买的商贩跨日零事件、零变化", () => {
    // OTHER 未卖出任何货（qty==seed_qty）。
    const before1 = qtyOf(OTHER, G1);
    const before2 = qtyOf(OTHER, G2);
    stepVendorRestock(crossDay());
    stepVendorRestock(crossDay());
    expect(qtyOf(OTHER, G1)).toBe(before1);
    expect(qtyOf(OTHER, G2)).toBe(before2);
    expect(restockEventsFor(OTHER, G1)).toHaveLength(0);
    expect(restockEventsFor(OTHER, G2)).toHaveLength(0);
  });

  it("多货并行：只回补低于 seed 的货", () => {
    store.setVendorGoodQty(NPC, G1, 2); // seed 5
    store.setVendorGoodQty(NPC, G2, 3); // seed 3（未售 → 不补）
    stepVendorRestock(crossDay());
    expect(qtyOf(NPC, G1)).toBe(3); // +1
    expect(qtyOf(NPC, G2)).toBe(3); // 不动
    expect(restockEventsFor(NPC, G1)).toHaveLength(1);
    expect(restockEventsFor(NPC, G2)).toHaveLength(0);
  });
});

describe("重启（重开 DB）后 seed_qty 与存量恢复", () => {
  it("卖出后关库重开，存量与初始存量均恢复 → 跨日仍正确回补", () => {
    // 用文件库以验证跨连接持久化。
    closeDb();
    store.__resetSeedQtyCacheForTests();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-restock-"));
    const dbFile = path.join(dir, "state.db");
    try {
      initDatabase(dbFile);
      store.__resetSeedQtyCacheForTests();
      store.seedVendor(NPC, "绸缎商贾", goods());
      store.setVendorGoodQty(NPC, G1, 3); // 卖出 2
      expect(store.getVendorSeedQty(NPC, G1)).toBe(5);

      // 关库重开（模拟服务重启）。
      closeDb();
      store.__resetSeedQtyCacheForTests();
      initDatabase(dbFile);
      store.__resetSeedQtyCacheForTests();

      // 存量与初始存量恢复。
      expect(qtyOf(NPC, G1)).toBe(3);
      expect(store.getVendorSeedQty(NPC, G1)).toBe(5);

      // 跨日仍按 seed 正确回补。
      stepVendorRestock({ day: 2, tick: 0 });
      expect(qtyOf(NPC, G1)).toBe(4);
    } finally {
      closeDb();
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
    }
  });

  it("旧库（无 seed_qty 列）回填为当前 qty", () => {
    closeDb();
    store.__resetSeedQtyCacheForTests();
    initDatabase(":memory:");
    // 手动建一个"旧库"vendor_stock 行（无 seed_qty 写入），再触发 ensure 回填。
    getDb()
      .prepare(
        `INSERT INTO vendor_stock (npc_id, good_id, name, kind, unit_price, qty, occupation)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run("legacy_npc", "lg1", "旧货", "tool", 5, 7, "旧铺");
    // 首次读取触发 ensureSeedQtyColumn → 回填 seed_qty = qty = 7。
    expect(store.getVendorSeedQty("legacy_npc", "lg1")).toBe(7);
  });
});
