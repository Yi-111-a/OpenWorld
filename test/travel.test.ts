import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { initDatabase, closeDb } from "../server/src/store/db.js";
import { reloadConfigs } from "../server/src/utils/config-loader.js";
import { __resetControlColumnCacheForTests, setControlledBy, clearAllControlled, getCharacterMapId, getCharacterIdsByMap, getCharacterPosition } from "../server/src/store/character-state-store.js";
import { WorldManager } from "../server/src/core/world-manager.js";
import { CharacterManager } from "../server/src/core/character-manager.js";
import { appContext } from "../server/src/services/app-context.js";
import travelRouter from "../server/src/api/routes/travel.js";
import { resolveTravel } from "../server/src/core/map-travel.js";
import { designMultiMapWorld } from "../orchestrator/src/multi-map-designer.mjs";
import { writeMultiMapWorld } from "../generators/map/src/multi-map-runner.mjs";

// WX-MAP-REQ-004 / WX-MAP-TEST-004 — 被控角色跨图 travel：map_id 改变、落目标图 portal、按图归属变化；非法被拒。

let app: express.Express;
let worldDir: string;
const MAIN = "npc_main_street_2"; // 陈阿狗（主街、main_area、自由）

beforeAll(async () => {
  worldDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-travel-"));
  const design = await designMultiMapWorld("宋朝汴京：主街连衙门");
  await writeMultiMapWorld(design, worldDir);

  initDatabase(":memory:");
  __resetControlColumnCacheForTests();
  reloadConfigs();
  const wm = new WorldManager();
  wm.initialize(worldDir);
  const cm = new CharacterManager(wm);
  cm.initialize();
  appContext.worldManager = wm;
  appContext.characterManager = cm;

  app = express();
  app.use(express.json());
  app.use("/api", travelRouter);
});

afterAll(() => {
  closeDb();
  try {
    fs.rmSync(worldDir, { recursive: true, force: true });
  } catch {
    // best effort
  }
});

describe("resolveTravel（纯逻辑）", () => {
  it("非被控角色不可跨图；未连通图被拒；连通图给出 portal 落点", () => {
    const view = appContext.worldManager.getMultiMapView();
    expect(resolveTravel({ view, currentMapId: "main_street", toMapId: "yamen", isControlled: false }).ok).toBe(false);
    expect(resolveTravel({ view, currentMapId: "main_street", toMapId: "ghost", isControlled: true }).ok).toBe(false);
    const ok = resolveTravel({ view, currentMapId: "main_street", toMapId: "yamen", isControlled: true });
    expect(ok.ok).toBe(true);
    expect(ok.toMapId).toBe("yamen");
    expect(ok.landing).toBeTruthy();
  });
});

describe("POST /api/travel（端点 + 落库）", () => {
  it("被控角色 main_street → yamen：map_id 改变、落 portal、按图归属变化", async () => {
    clearAllControlled();
    setControlledBy(MAIN, "player");
    expect(getCharacterMapId(MAIN)).toBe("main_street");
    expect(getCharacterIdsByMap("main_street")).toContain(MAIN);

    const res = await request(app).post("/api/travel").send({ characterId: MAIN, toMapId: "yamen", viaPortal: true });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.toMapId).toBe("yamen");
    expect(res.body.landing).toBeTruthy();

    expect(getCharacterMapId(MAIN)).toBe("yamen");
    expect(getCharacterIdsByMap("yamen")).toContain(MAIN);
    expect(getCharacterIdsByMap("main_street")).not.toContain(MAIN);
    const pos = getCharacterPosition(MAIN);
    expect(pos).toEqual({ x: res.body.landing.x, y: res.body.landing.y });
  });

  it("非被控角色 travel 被拒（409）且状态不变", async () => {
    clearAllControlled();
    const other = "npc_yamen_1"; // 张三（未接管）
    const before = getCharacterMapId(other);
    const res = await request(app).post("/api/travel").send({ characterId: other, toMapId: "main_street" });
    expect(res.status).toBe(409);
    expect(getCharacterMapId(other)).toBe(before);
  });

  it("未知角色 → 404", async () => {
    const res = await request(app).post("/api/travel").send({ characterId: "nobody", toMapId: "yamen" });
    expect(res.status).toBe(404);
  });
});

describe("GET /api/map/:mapId", () => {
  it("返回该图渲染数据 + 出边", async () => {
    const res = await request(app).get("/api/map/yamen");
    expect(res.status).toBe(200);
    expect(res.body.map.id).toBe("yamen");
    expect(res.body.map.assets.tmj).toContain("map/yamen/");
    expect(res.body.outgoing.some((e: { toMapId: string }) => e.toMapId === "main_street")).toBe(true);
  });

  it("未知图 → 404", async () => {
    const res = await request(app).get("/api/map/ghost");
    expect(res.status).toBe(404);
  });
});
