import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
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
import * as needsStore from "../server/src/store/needs-store.js";
import { WorldManager } from "../server/src/core/world-manager.js";
import { CharacterManager } from "../server/src/core/character-manager.js";
import { appContext } from "../server/src/services/app-context.js";
import { seedEconomy } from "../server/src/services/economy-seed.js";
import { absoluteTick } from "../server/src/utils/time-helpers.js";
import combatRouter from "../server/src/api/routes/combat.js";
import { designMultiMapWorld } from "../orchestrator/src/multi-map-designer.mjs";
import { writeMultiMapWorld } from "../generators/map/src/multi-map-runner.mjs";

// WX-COMBAT-REQ-002 / WX-COMBAT-AC-002 — 攻击命令：被控攻击者→目标 hp 减 + combat_attack 事件 + 非法矩阵 + 重启恢复。

let app: express.Express;
let worldDir: string;
let dbFile: string;
const ATTACKER = "npc_main_street_0";
const TARGET = "npc_main_street_1";
const CROSS = "npc_yamen_0"; // 跨图目标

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

beforeAll(async () => {
  worldDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-combat-"));
  dbFile = path.join(worldDir, "state.db");
  const design = await designMultiMapWorld("宋朝汴京：主街连衙门");
  await writeMultiMapWorld(design, worldDir);
  initDatabase(dbFile);
  buildRuntime();
  app = express();
  app.use(express.json());
  app.use("/api", combatRouter);
});

afterAll(() => {
  closeDb();
  try { fs.rmSync(worldDir, { recursive: true, force: true }); } catch { /* best effort */ }
});

beforeEach(() => clearAllControlled());

describe("POST /api/attack（被控攻击者）", () => {
  it("合法攻击：目标 hp -20、体力不变、combat_attack 事件落库", async () => {
    setControlledBy(ATTACKER, "player");
    needsStore.setNeeds(TARGET, 100, 50, tick());

    const res = await request(app).post("/api/attack").send({ attackerId: ATTACKER, targetId: TARGET });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, damage: 20, targetHpBefore: 100, targetHpAfter: 80, defeated: false });

    const row = needsStore.getNeedsRow(TARGET)!;
    expect(row.hp).toBe(80);
    expect(row.stamina).toBe(50); // 体力不受攻击影响

    const ev = getDb().prepare(`SELECT data FROM events WHERE type='combat_attack' AND actor_id=? AND target_id=? ORDER BY rowid DESC LIMIT 1`).get(ATTACKER, TARGET) as { data: string } | undefined;
    expect(ev).toBeTruthy();
    expect(JSON.parse(ev!.data)).toMatchObject({ damage: 20, targetHpAfter: 80, defeated: false });
  });

  it("连击至 0 → defeated", async () => {
    setControlledBy(ATTACKER, "player");
    needsStore.setNeeds(TARGET, 30, 50, tick());
    let last: any;
    for (let i = 0; i < 2; i++) {
      last = (await request(app).post("/api/attack").send({ attackerId: ATTACKER, targetId: TARGET })).body;
    }
    expect(needsStore.getNeedsRow(TARGET)!.hp).toBe(0);
    expect(last.defeated).toBe(true);
  });

  it("未被控攻击者 → 409 not_controlled，hp 不变", async () => {
    needsStore.setNeeds(TARGET, 90, 50, tick());
    const res = await request(app).post("/api/attack").send({ attackerId: ATTACKER, targetId: TARGET });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("not_controlled");
    expect(needsStore.getNeedsRow(TARGET)!.hp).toBe(90);
  });

  it("自打 → 400 self_target；跨图 → 409 cross_map；已被击败 → 409 target_defeated", async () => {
    setControlledBy(ATTACKER, "player");
    expect((await request(app).post("/api/attack").send({ attackerId: ATTACKER, targetId: ATTACKER })).status).toBe(400);

    const cross = await request(app).post("/api/attack").send({ attackerId: ATTACKER, targetId: CROSS });
    expect(cross.status).toBe(409);
    expect(cross.body.code).toBe("cross_map");

    needsStore.setNeeds(TARGET, 0, 50, tick());
    const dead = await request(app).post("/api/attack").send({ attackerId: ATTACKER, targetId: TARGET });
    expect(dead.status).toBe(409);
    expect(dead.body.code).toBe("target_defeated");
  });

  it("未知角色 → 404", async () => {
    setControlledBy(ATTACKER, "player");
    expect((await request(app).post("/api/attack").send({ attackerId: ATTACKER, targetId: "nobody" })).status).toBe(404);
  });
});

describe("重启恢复（WX-COMBAT-AC-002）", () => {
  it("关库重开后战斗后的 hp 保持（复用 Phase 4 持久化）", () => {
    clearAllControlled();
    needsStore.setNeeds(TARGET, 55, 40, tick());
    const before = needsStore.getNeedsRow(TARGET);

    closeDb();
    initDatabase(dbFile);
    buildRuntime();

    expect(needsStore.getNeedsRow(TARGET)).toEqual(before);
  });
});
