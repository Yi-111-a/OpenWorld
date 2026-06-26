import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { initDatabase, closeDb } from "../server/src/store/db.js";
import * as needsStore from "../server/src/store/needs-store.js";
import { settleNeeds, staminaDecayPerTick } from "../server/src/core/needs.js";

// WX-NEED-REQ-001 / WX-NEED-TEST-001（持久层）—— 需求读写 + 缺省播种不覆盖 + 衰减按读取时刻结算。

beforeAll(() => initDatabase(":memory:"));
afterAll(() => closeDb());

describe("needs-store", () => {
  it("seed 只在缺省时播种；set 覆盖；get 取原始行", () => {
    needsStore.seedNeeds("c1", 100, 100, 0);
    needsStore.seedNeeds("c1", 50, 50, 99); // 已存在 → 不覆盖
    expect(needsStore.getNeedsRow("c1")).toEqual({ hp: 100, stamina: 100, updatedTick: 0 });

    needsStore.setNeeds("c1", 80, 40, 12);
    expect(needsStore.getNeedsRow("c1")).toEqual({ hp: 80, stamina: 40, updatedTick: 12 });
    expect(needsStore.getNeedsRow("unknown")).toBeNull();
  });

  it("配合 settleNeeds：读取时按经过 tick 衰减体力（一天 10 tick → 每 tick −2）", () => {
    needsStore.setNeeds("c2", 100, 100, 10);
    const row = needsStore.getNeedsRow("c2")!;
    const rate = staminaDecayPerTick(10); // 20/10 = 2 每 tick
    expect(settleNeeds(row, 20, rate).stamina).toBe(80); // 过 10 tick → −20
    expect(settleNeeds(row, 10, rate).stamina).toBe(100); // 同刻 → 不变
  });
});
