// test/relationship-store.test.ts
// WX-REL-REQ-001 / WX-REL-AC-001 — 关系表结构 + 存取层。

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { initDatabase, closeDb } from "../server/src/store/db.js";
import {
  getRelationship,
  getAllRelationships,
  getRelationshipsFrom,
  getRelationshipsTo,
  upsertRelationship,
  bumpRelationship,
  setLabel,
  getWatermark,
  setWatermark,
  isEventProcessed,
  markEventProcessed,
} from "../server/src/store/relationship-store.js";

let dbPath: string;

beforeEach(() => {
  dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "wx-rel-store-")), "state.db");
  initDatabase(dbPath);
});

afterEach(() => {
  closeDb();
  try {
    fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
  } catch {
    /* best effort */
  }
});

describe("getRelationship — 缺省读", () => {
  it("无记录的 (a,b) 读为陌生人中性缺省", () => {
    const row = getRelationship("a", "b");
    expect(row).toEqual({
      fromId: "a",
      toId: "b",
      affinity: 0,
      familiarity: 0,
      label: "陌生人",
      labelIsFixed: false,
      dailyKey: null,
      dailyAffinityUsed: 0,
      dailyFamiliarityUsed: 0,
    });
  });
});

describe("upsertRelationship / bumpRelationship", () => {
  it("bumpRelationship 读-加-钳-写，返回写入后的新值", () => {
    const r1 = bumpRelationship({ fromId: "a", toId: "b", affinityDelta: 10, familiarityDelta: 5 });
    expect(r1.affinity).toBe(10);
    expect(r1.familiarity).toBe(5);

    const r2 = bumpRelationship({ fromId: "a", toId: "b", affinityDelta: 5, familiarityDelta: 3 });
    expect(r2.affinity).toBe(15);
    expect(r2.familiarity).toBe(8);
  });

  it("affinity 钳制到 [-100,100]", () => {
    const r1 = bumpRelationship({ fromId: "a", toId: "b", affinityDelta: 500, familiarityDelta: 0 });
    expect(r1.affinity).toBe(100);
    const r2 = bumpRelationship({ fromId: "a", toId: "b", affinityDelta: -1000, familiarityDelta: 0 });
    expect(r2.affinity).toBe(-100);
  });

  it("familiarity 钳制到 [0,100] 且只增：传负 delta 不倒退（防御式）", () => {
    bumpRelationship({ fromId: "a", toId: "b", affinityDelta: 0, familiarityDelta: 20 });
    const after = bumpRelationship({ fromId: "a", toId: "b", affinityDelta: 0, familiarityDelta: -5 });
    expect(after.familiarity).toBe(20); // 不倒退
  });

  it("familiarity 顶到 100 后继续加不再上升", () => {
    bumpRelationship({ fromId: "a", toId: "b", affinityDelta: 0, familiarityDelta: 500 });
    const after = bumpRelationship({ fromId: "a", toId: "b", affinityDelta: 0, familiarityDelta: 10 });
    expect(after.familiarity).toBe(100);
  });

  it("dailyKey 变化（跨日）重置该对的每日已用额度", () => {
    const day1 = bumpRelationship({ fromId: "a", toId: "b", affinityDelta: 2, familiarityDelta: 1, dailyKey: "day:1" });
    expect(day1.dailyAffinityUsed).toBe(2);
    expect(day1.dailyFamiliarityUsed).toBe(1);

    const day1Again = bumpRelationship({ fromId: "a", toId: "b", affinityDelta: 2, familiarityDelta: 1, dailyKey: "day:1" });
    expect(day1Again.dailyAffinityUsed).toBe(4);

    const day2 = bumpRelationship({ fromId: "a", toId: "b", affinityDelta: 2, familiarityDelta: 1, dailyKey: "day:2" });
    expect(day2.dailyAffinityUsed).toBe(2); // 跨日重置
    expect(day2.dailyFamiliarityUsed).toBe(1);
  });
});

describe("setLabel", () => {
  it("更新标签，数值不变", () => {
    bumpRelationship({ fromId: "a", toId: "b", affinityDelta: 12, familiarityDelta: 12 });
    setLabel("a", "b", "熟人");
    const row = getRelationship("a", "b");
    expect(row.label).toBe("熟人");
    expect(row.affinity).toBe(12);
    expect(row.familiarity).toBe(12);
  });
});

describe("getAllRelationships / getRelationshipsFrom / getRelationshipsTo", () => {
  it("按 from_id,to_id 字典序返回全量边", () => {
    upsertRelationship({ fromId: "b", toId: "c", affinity: 1, familiarity: 1, label: "熟人", labelIsFixed: false, dailyKey: null, dailyAffinityUsed: 0, dailyFamiliarityUsed: 0 });
    upsertRelationship({ fromId: "a", toId: "b", affinity: 1, familiarity: 1, label: "熟人", labelIsFixed: false, dailyKey: null, dailyAffinityUsed: 0, dailyFamiliarityUsed: 0 });
    const all = getAllRelationships();
    expect(all.map((r) => `${r.fromId}->${r.toId}`)).toEqual(["a->b", "b->c"]);
  });

  it("getRelationshipsFrom / getRelationshipsTo 按方向过滤", () => {
    upsertRelationship({ fromId: "a", toId: "b", affinity: 1, familiarity: 1, label: "熟人", labelIsFixed: false, dailyKey: null, dailyAffinityUsed: 0, dailyFamiliarityUsed: 0 });
    upsertRelationship({ fromId: "a", toId: "c", affinity: 1, familiarity: 1, label: "熟人", labelIsFixed: false, dailyKey: null, dailyAffinityUsed: 0, dailyFamiliarityUsed: 0 });
    upsertRelationship({ fromId: "c", toId: "a", affinity: 1, familiarity: 1, label: "熟人", labelIsFixed: false, dailyKey: null, dailyAffinityUsed: 0, dailyFamiliarityUsed: 0 });

    expect(getRelationshipsFrom("a").map((r) => r.toId)).toEqual(["b", "c"]);
    expect(getRelationshipsTo("a").map((r) => r.fromId)).toEqual(["c"]);
  });
});

describe("重启持久化", () => {
  it("重新 initDatabase 指向同一 db 文件 → 既有关系行原样读回", () => {
    bumpRelationship({ fromId: "a", toId: "b", affinityDelta: 30, familiarityDelta: 20 });
    closeDb();
    initDatabase(dbPath);
    const row = getRelationship("a", "b");
    expect(row.affinity).toBe(30);
    expect(row.familiarity).toBe(20);
  });
});

describe("水位线 + 去重集", () => {
  it("getWatermark 缺行读为 0，setWatermark 后原样读回", () => {
    expect(getWatermark()).toBe(0);
    setWatermark(42);
    expect(getWatermark()).toBe(42);
    setWatermark(100);
    expect(getWatermark()).toBe(100);
  });

  it("isEventProcessed / markEventProcessed", () => {
    expect(isEventProcessed("ev1")).toBe(false);
    markEventProcessed("ev1");
    expect(isEventProcessed("ev1")).toBe(true);
    // 重复标记不抛（INSERT OR IGNORE）。
    expect(() => markEventProcessed("ev1")).not.toThrow();
  });
});
