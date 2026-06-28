import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { initDatabase, closeDb, getDb } from "../server/src/store/db.js";
import { reloadConfigs } from "../server/src/utils/config-loader.js";
import {
  __resetControlColumnCacheForTests,
  setControlledBy,
  clearAllControlled,
} from "../server/src/store/character-state-store.js";
import * as economyStore from "../server/src/store/economy-store.js";
import * as needsStore from "../server/src/store/needs-store.js";
import { WorldManager } from "../server/src/core/world-manager.js";
import { CharacterManager } from "../server/src/core/character-manager.js";
import { appContext } from "../server/src/services/app-context.js";
import { seedEconomy } from "../server/src/services/economy-seed.js";
import { stepAiNeeds } from "../server/src/services/needs-ai.js";
import { absoluteTick, getTicksPerScene } from "../server/src/utils/time-helpers.js";
import { settleNeeds, staminaDecayPerTick } from "../server/src/core/needs.js";
import { designMultiMapWorld } from "../orchestrator/src/multi-map-designer.mjs";
import { writeMultiMapWorld } from "../generators/map/src/multi-map-runner.mjs";

// WX-AUTO-REQ-002 / WX-AUTO-AC-002 — AI 自主满足需求：低体力→买食物→用→恢复；被控排除；有界；重启恢复。

let worldDir: string;
let dbFile: string;
const HUNGRY = "npc_main_street_0"; // 低体力 AI
const FOOD_SELLER = "npc_main_street_1"; // 同图食摊（保证有食物货）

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

/** 保证 FOOD_SELLER 卖一件确定的食物（不依赖随机生成的职业）。 */
function ensureFoodVendor() {
  getDb()
    .prepare(
      `INSERT OR IGNORE INTO vendor_stock (npc_id, good_id, name, kind, unit_price, qty, occupation)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(FOOD_SELLER, "test_bun", "炊饼", "consumable", 3, 20, "食摊");
}

function curStamina(id: string): number {
  const tick = absoluteTick(appContext.worldManager.getCurrentTime());
  const row = needsStore.getNeedsRow(id);
  if (!row) return 100;
  return settleNeeds(row, tick, staminaDecayPerTick(getTicksPerScene())).stamina;
}

beforeAll(async () => {
  worldDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-autonomy-"));
  dbFile = path.join(worldDir, "state.db");
  const design = await designMultiMapWorld("宋朝汴京：主街连衙门");
  await writeMultiMapWorld(design, worldDir);
  initDatabase(dbFile);
  buildRuntime();
  ensureFoodVendor();
});

afterAll(() => {
  closeDb();
  try { fs.rmSync(worldDir, { recursive: true, force: true }); } catch { /* best effort */ }
});

beforeEach(() => clearAllControlled());

describe("自主觅食闭环（买→用→恢复）", () => {
  it("低体力 AI 无食物 → 第一拍买到食物（金币减、货存减、背包多、autonomy 事件、声望+3）", () => {
    const tick = absoluteTick(appContext.worldManager.getCurrentTime());
    needsStore.setNeeds(HUNGRY, 100, 35, tick); // 体力 35 < 40 → 饿
    economyStore.setGold(HUNGRY, 500);
    // 清空背包，确保走"买"分支。
    for (const it of economyStore.getInventory(HUNGRY)) economyStore.removeInventoryItem(HUNGRY, it.name, it.kind, it.qty);

    const gold0 = economyStore.getGold(HUNGRY);

    const r = stepAiNeeds([HUNGRY, FOOD_SELLER]);
    expect(r.bought).toContain(HUNGRY);
    expect(economyStore.getGold(HUNGRY)).toBeLessThan(gold0);
    expect(economyStore.getInventory(HUNGRY).some((i) => i.kind === "consumable")).toBe(true);

    // autonomy 标记的 npc_goods_sold 事件落库（卖家=同图某食摊，由事件 target_id 给出）。
    const ev = getDb().prepare(`SELECT target_id, tags FROM events WHERE type='npc_goods_sold' AND actor_id=? ORDER BY rowid DESC LIMIT 1`).get(HUNGRY) as { target_id: string; tags: string };
    expect(JSON.parse(ev.tags)).toContain("autonomy");
    expect(ev.target_id).not.toBe(HUNGRY); // 不是向自己买
    // 该卖家对买家声望 +3（Phase 8 复用）。
    const rep = getDb().prepare(`SELECT score FROM reputation WHERE holder_id=? AND toward_id=?`).get(ev.target_id, HUNGRY) as { score: number } | undefined;
    expect(rep?.score).toBe(3);
  });

  it("背包有食物的低体力 AI → 用掉食物，体力回升（autonomy item_used）", () => {
    // 承接上例：HUNGRY 现有食物、体力仍 35。
    const before = curStamina(HUNGRY);
    const r = stepAiNeeds([HUNGRY]);
    expect(r.used).toContain(HUNGRY);
    expect(curStamina(HUNGRY)).toBeGreaterThan(before);
    const ev = getDb().prepare(`SELECT tags FROM events WHERE type='item_used' AND actor_id=? ORDER BY rowid DESC LIMIT 1`).get(HUNGRY) as { tags: string };
    expect(JSON.parse(ev.tags)).toContain("autonomy");
  });

  it("连跑若干拍后体力回升过阈值（≥40），随后不再动作", () => {
    const tick = absoluteTick(appContext.worldManager.getCurrentTime());
    needsStore.setNeeds(HUNGRY, 100, 30, tick);
    economyStore.setGold(HUNGRY, 500);
    for (const it of economyStore.getInventory(HUNGRY)) economyStore.removeInventoryItem(HUNGRY, it.name, it.kind, it.qty);

    let acted = 0;
    for (let i = 0; i < 8; i++) {
      const r = stepAiNeeds([HUNGRY, FOOD_SELLER]);
      if (r.bought.length || r.used.length) acted++;
      else break;
    }
    expect(acted).toBeGreaterThanOrEqual(2); // 至少 买 + 用
    expect(curStamina(HUNGRY)).toBeGreaterThanOrEqual(40);
    // 阈值之上 → 不再动作。
    const idle = stepAiNeeds([HUNGRY, FOOD_SELLER]);
    expect(idle.bought.length + idle.used.length).toBe(0);
  });

  it("被控 AI 即使低体力也不被自主处理", () => {
    const tick = absoluteTick(appContext.worldManager.getCurrentTime());
    needsStore.setNeeds(HUNGRY, 100, 10, tick);
    economyStore.setGold(HUNGRY, 500);
    for (const it of economyStore.getInventory(HUNGRY)) economyStore.removeInventoryItem(HUNGRY, it.name, it.kind, it.qty);
    setControlledBy(HUNGRY, "player");

    const gold0 = economyStore.getGold(HUNGRY);
    const r = stepAiNeeds([HUNGRY, FOOD_SELLER]);
    expect(r.bought).not.toContain(HUNGRY);
    expect(r.used).not.toContain(HUNGRY);
    expect(economyStore.getGold(HUNGRY)).toBe(gold0); // 状态不变
  });

  it("maxActionsPerTick 有界：两个低体力 AI、上限 1 → 仅一个动作", () => {
    clearAllControlled();
    const tick = absoluteTick(appContext.worldManager.getCurrentTime());
    for (const ai of [HUNGRY, "npc_main_street_2"]) {
      needsStore.setNeeds(ai, 100, 20, tick);
      economyStore.setGold(ai, 500);
      for (const it of economyStore.getInventory(ai)) economyStore.removeInventoryItem(ai, it.name, it.kind, it.qty);
    }
    const r = stepAiNeeds([HUNGRY, "npc_main_street_2", FOOD_SELLER], { maxActionsPerTick: 1 });
    expect(r.bought.length + r.used.length).toBe(1);
  });
});

describe("重启恢复（WX-AUTO-AC-002）", () => {
  it("关库重开后自主产生的金币/背包/体力保持", () => {
    clearAllControlled();
    const tick = absoluteTick(appContext.worldManager.getCurrentTime());
    needsStore.setNeeds(HUNGRY, 100, 30, tick);
    economyStore.setGold(HUNGRY, 500);
    stepAiNeeds([HUNGRY, FOOD_SELLER]); // 买一次

    const gold = economyStore.getGold(HUNGRY);
    const inv = economyStore.getInventory(HUNGRY).map((i) => `${i.name}:${i.qty}`).sort();
    const needs = needsStore.getNeedsRow(HUNGRY);

    closeDb();
    initDatabase(dbFile);
    buildRuntime();

    expect(economyStore.getGold(HUNGRY)).toBe(gold);
    expect(economyStore.getInventory(HUNGRY).map((i) => `${i.name}:${i.qty}`).sort()).toEqual(inv);
    expect(needsStore.getNeedsRow(HUNGRY)).toEqual(needs);
  });
});
