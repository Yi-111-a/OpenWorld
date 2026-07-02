import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { initDatabase, closeDb, getDb } from "../server/src/store/db.js";
import { reloadConfigs } from "../server/src/utils/config-loader.js";
import {
  __resetControlColumnCacheForTests,
  clearAllControlled,
} from "../server/src/store/character-state-store.js";
import * as needsStore from "../server/src/store/needs-store.js";
import * as reputationStore from "../server/src/store/reputation-store.js";
import { WorldManager } from "../server/src/core/world-manager.js";
import { CharacterManager } from "../server/src/core/character-manager.js";
import { appContext } from "../server/src/services/app-context.js";
import { seedEconomy } from "../server/src/services/economy-seed.js";
import { absoluteTick } from "../server/src/utils/time-helpers.js";
import { attack } from "../server/src/services/combat-service.js";
import { resolveReputationDelta, adjustUnitPrice } from "../server/src/core/reputation.js";
import { resolveBuy } from "../server/src/core/economy.js";
import { designMultiMapWorld } from "../orchestrator/src/multi-map-designer.mjs";
import { writeMultiMapWorld } from "../generators/map/src/multi-map-runner.mjs";

// WX-REP-REQ-007 / AC-REP-007 —— 负向声望：攻击 → 受害者对攻击者 -20 + reputation_changed 事件 + 溢价；
// resolveReputationDelta("quest_abandoned") === -5，既有正向映射逐值不变。

let worldDir: string;
let dbFile: string;
const ATTACKER = "npc_main_street_0";
const TARGET = "npc_main_street_1";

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

function tick(): number {
  return absoluteTick(appContext.worldManager.getCurrentTime());
}

function repChangedEvents(holderId: string, towardId: string) {
  return (
    getDb()
      .prepare(`SELECT data FROM events WHERE type='reputation_changed' ORDER BY rowid`)
      .all() as Array<{ data: string }>
  )
    .map((r) => JSON.parse(r.data) as { holderId: string; towardId: string; delta: number; sourceType: string })
    .filter((d) => d.holderId === holderId && d.towardId === towardId);
}

beforeAll(async () => {
  worldDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-rep-neg-"));
  dbFile = path.join(worldDir, "state.db");
  const design = await designMultiMapWorld("宋朝汴京：主街连衙门");
  await writeMultiMapWorld(design, worldDir);
  initDatabase(dbFile);
  buildRuntime();
});

afterAll(() => {
  closeDb();
  try { fs.rmSync(worldDir, { recursive: true, force: true }); } catch { /* best effort */ }
});

beforeEach(() => {
  clearAllControlled();
  reputationStore.setReputation(TARGET, ATTACKER, 0);
  needsStore.setNeeds(TARGET, 100, 50, tick());
});

describe("AC-REP-007 · 攻击的负向声望后果", () => {
  it("一次攻击：受害者对攻击者声望 = 原值-20，reputation_changed 事件落库", () => {
    reputationStore.setReputation(TARGET, ATTACKER, 30);
    const before = reputationStore.getReputation(TARGET, ATTACKER);
    expect(before).toBe(30);

    const r = attack(ATTACKER, TARGET, {
      characterManager: appContext.characterManager,
      worldManager: appContext.worldManager,
    });
    expect(r.ok).toBe(true);

    // 声望 -20（受害者 TARGET 对攻击者 ATTACKER）。
    expect(reputationStore.getReputation(TARGET, ATTACKER)).toBe(10);

    // reputation_changed 事件落库（holder=受害者，toward=攻击者，delta=-20）。
    const evs = repChangedEvents(TARGET, ATTACKER);
    expect(evs.length).toBeGreaterThanOrEqual(1);
    const last = evs[evs.length - 1];
    expect(last).toMatchObject({ sourceType: "combat_attack", delta: -20 });
  });

  it("攻击者随后向受害者购买时按声望公式溢价（受害者 wary → 加价）", () => {
    // 攻击一次 → 受害者对攻击者 = -20（wary 区）。
    reputationStore.setReputation(TARGET, ATTACKER, 0);
    needsStore.setNeeds(TARGET, 100, 50, tick());
    attack(ATTACKER, TARGET, {
      characterManager: appContext.characterManager,
      worldManager: appContext.worldManager,
    });
    const score = reputationStore.getReputation(TARGET, ATTACKER);
    expect(score).toBe(-20);

    // 受害者作为卖家，对攻击者（买家）的调价：score=-20 → 单价 > 基准价。
    const basePrice = 20;
    const expectedUnit = adjustUnitPrice(basePrice, score);
    expect(expectedUnit).toBeGreaterThan(basePrice);
    expect(expectedUnit).toBe(Math.max(1, Math.round(basePrice * (1 - score * 0.004)))); // 精确公式

    // resolveBuy 用同一 reputationScore 得到相同溢价单价。
    const res = resolveBuy({
      buyer: { id: ATTACKER, mapId: null, location: "main_area", gold: 1000, slotCount: 0, slots: 12 },
      seller: { id: TARGET, mapId: null, location: "main_area" },
      goods: [{ goodId: "g1", name: "细绸", kind: "treasure", unitPrice: basePrice, qty: 5 }],
      goodId: "g1",
      qty: 1,
      reputationScore: score,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.unitPrice).toBe(expectedUnit);
      expect(res.unitPrice).toBeGreaterThan(res.basePrice);
    }
  });

  it("无攻击 → 声望零变化、无 reputation_changed 事件（本对）", () => {
    reputationStore.setReputation(TARGET, ATTACKER, 5);
    const evBefore = repChangedEvents(TARGET, ATTACKER).length;
    // 不攻击。
    expect(reputationStore.getReputation(TARGET, ATTACKER)).toBe(5);
    expect(repChangedEvents(TARGET, ATTACKER).length).toBe(evBefore);
  });
});

describe("AC-REP-007 · quest_abandoned 映射与既有映射不变", () => {
  it("quest_abandoned === -5；combat_attack === -20；既有正向映射逐值不变", () => {
    expect(resolveReputationDelta("quest_abandoned")).toBe(-5);
    expect(resolveReputationDelta("combat_attack")).toBe(-20);
    expect(resolveReputationDelta("quest_completed")).toBe(15);
    expect(resolveReputationDelta("npc_goods_sold")).toBe(3);
    expect(resolveReputationDelta("npc_goods_bought")).toBe(1);
    expect(resolveReputationDelta("dialogue")).toBe(0);
    expect(resolveReputationDelta("unknown_event")).toBe(0);
  });
});
