import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { initDatabase, closeDb, getDb } from "../server/src/store/db.js";
import * as reputationStore from "../server/src/store/reputation-store.js";

// WX-REP-REQ-002 / WX-REP-AC-002（持久层）——
// 声望读写：缺省 0、bump 累加+钳制、重启恢复；既有表零改动。

describe("reputation-store（内存库：缺省/累加/钳制）", () => {
  beforeAll(() => initDatabase(":memory:"));
  afterAll(() => closeDb());

  it("无记录读为 0（陌生=中性）", () => {
    expect(reputationStore.getReputation("npc_a", "player_b")).toBe(0);
  });

  it("bump 累加并落库，返回新分值", () => {
    expect(reputationStore.bumpReputation("npc_a", "player_b", 15)).toBe(15);
    expect(reputationStore.getReputation("npc_a", "player_b")).toBe(15);
    expect(reputationStore.bumpReputation("npc_a", "player_b", 3)).toBe(18);
    expect(reputationStore.getReputation("npc_a", "player_b")).toBe(18);
  });

  it("bump 超界被钳于 [-100,100]", () => {
    reputationStore.setReputation("npc_a", "player_b", 0);
    expect(reputationStore.bumpReputation("npc_a", "player_b", 90)).toBe(90);
    expect(reputationStore.bumpReputation("npc_a", "player_b", 90)).toBe(100); // 钳上界
    expect(reputationStore.bumpReputation("npc_a", "player_b", -300)).toBe(-100); // 钳下界
  });

  it("有向：(a→b) 与 (b→a) 互不影响", () => {
    reputationStore.setReputation("a", "b", 40);
    reputationStore.setReputation("b", "a", -10);
    expect(reputationStore.getReputation("a", "b")).toBe(40);
    expect(reputationStore.getReputation("b", "a")).toBe(-10);
  });

  it("列举：getReputationsToward / getReputationsHeldBy", () => {
    reputationStore.setReputation("npc_x", "hero", 20);
    reputationStore.setReputation("npc_y", "hero", -5);
    const toward = reputationStore.getReputationsToward("hero").map((r) => `${r.holderId}:${r.score}`).sort();
    expect(toward).toEqual(["npc_x:20", "npc_y:-5"].sort());
    reputationStore.setReputation("npc_x", "villain", 7);
    const held = reputationStore.getReputationsHeldBy("npc_x").map((r) => `${r.towardId}:${r.score}`).sort();
    expect(held).toEqual(["hero:20", "villain:7"].sort());
  });
});

describe("reputation 重启恢复（WX-REP-AC-002）+ 既有表零改动", () => {
  let worldDir: string;
  let dbFile: string;

  beforeAll(() => {
    worldDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-rep-"));
    dbFile = path.join(worldDir, "state.db");
    initDatabase(dbFile);
  });

  afterAll(() => {
    closeDb();
    try {
      fs.rmSync(worldDir, { recursive: true, force: true });
    } catch {
      // best effort
    }
  });

  it("关库重开后声望逐条一致（不被重置）", () => {
    reputationStore.setReputation("npc_main_street_1", "npc_main_street_0", 33, { day: 2, tick: 5 });
    reputationStore.setReputation("npc_yamen_0", "npc_main_street_0", -40, { day: 2, tick: 6 });

    closeDb();
    initDatabase(dbFile);

    expect(reputationStore.getReputation("npc_main_street_1", "npc_main_street_0")).toBe(33);
    expect(reputationStore.getReputation("npc_yamen_0", "npc_main_street_0")).toBe(-40);
  });

  it("既有表仍在（character_wallets / quests / vendor_stock 结构未被破坏）", () => {
    const tables = (getDb()
      .prepare(`SELECT name FROM sqlite_master WHERE type='table'`)
      .all() as Array<{ name: string }>).map((r) => r.name);
    for (const t of ["reputation", "character_wallets", "inventory_items", "vendor_stock", "quests", "quest_progress", "events", "memories"]) {
      expect(tables).toContain(t);
    }
    // reputation 的 CHECK 约束生效：越界写入直接被钳（不抛）。
    reputationStore.setReputation("h", "t", 999);
    expect(reputationStore.getReputation("h", "t")).toBe(100);
  });
});
