import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { initDatabase, closeDb } from "../server/src/store/db.js";
import { reloadConfigs } from "../server/src/utils/config-loader.js";
import {
  __resetControlColumnCacheForTests,
  setControlledBy,
  clearAllControlled,
} from "../server/src/store/character-state-store.js";
import * as memoryStore from "../server/src/store/memory-store.js";
import * as questStore from "../server/src/store/quest-store.js";
import * as reputationStore from "../server/src/store/reputation-store.js";
import { WorldManager } from "../server/src/core/world-manager.js";
import { CharacterManager } from "../server/src/core/character-manager.js";
import { appContext } from "../server/src/services/app-context.js";
import { seedEconomy } from "../server/src/services/economy-seed.js";
import { seedQuests } from "../server/src/services/quest-seed.js";
import questsRouter from "../server/src/api/routes/quests.js";
import reputationRouter from "../server/src/api/routes/reputation.js";
import { designMultiMapWorld } from "../orchestrator/src/multi-map-designer.mjs";
import { writeMultiMapWorld } from "../generators/map/src/multi-map-runner.mjs";

// WX-REP-REQ-005 / WX-REP-AC-005 — 态度暴露 + 委托门控：
// GET /api/reputation；戒备(≤-25)拒接 low_reputation 且进度不变；陌生(0)照常可接（Phase 7 不变）。

let app: express.Express;
let worldDir: string;
const GIVER = "npc_main_street_1";
const STRANGER = "npc_main_street_0"; // 零声望接取者
const WARY = "npc_main_street_2"; // 被委托人戒备的接取者
let fetchQid = "";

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

beforeAll(async () => {
  worldDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-rep-gate-"));
  const design = await designMultiMapWorld("宋朝汴京：主街连衙门");
  await writeMultiMapWorld(design, worldDir);
  initDatabase(path.join(worldDir, "state.db"));
  buildRuntime();

  const time = appContext.worldManager.getCurrentTime();
  appContext.characterManager.memoryManager.addMemory({
    characterId: GIVER, type: "experience", content: "丢了一支牧笛，想找回。", gameTime: time,
    importance: 8, emotionalValence: -1, emotionalIntensity: 3, relatedObjects: ["牧笛"], relatedLocation: "main_area", tags: ["loss"],
  });
  seedQuests({
    npcs: appContext.characterManager.getAllProfiles().map((p) => ({ id: p.id, name: p.name })),
    getMemories: (id) => memoryStore.getMemoriesByCharacter(id),
    gameTime: time,
    resolveName: (id) => { try { return appContext.characterManager.getProfile(id).name; } catch { return undefined; } },
  });
  fetchQid = questStore.listQuestsByGivers([GIVER])[0]?.id ?? "";

  app = express();
  app.use(express.json());
  app.use("/api", questsRouter);
  app.use("/api", reputationRouter);
});

afterAll(() => {
  closeDb();
  try { fs.rmSync(worldDir, { recursive: true, force: true }); } catch { /* best effort */ }
});

beforeEach(() => clearAllControlled());

describe("GET /api/reputation（态度暴露）", () => {
  it("缺省返回 0 / neutral / 中立", async () => {
    const res = await request(app).get(`/api/reputation?holderId=${GIVER}&towardId=${STRANGER}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ holderId: GIVER, towardId: STRANGER, score: 0, tier: "neutral", label: "中立" });
  });

  it("戒备分值返回 wary / 戒备", async () => {
    reputationStore.setReputation(GIVER, WARY, -30);
    const res = await request(app).get(`/api/reputation?holderId=${GIVER}&towardId=${WARY}`);
    expect(res.body).toMatchObject({ score: -30, tier: "wary", label: "戒备" });
  });

  it("缺参 → 400", async () => {
    const res = await request(app).get(`/api/reputation?holderId=${GIVER}`);
    expect(res.status).toBe(400);
  });

  it("GET /api/reputation/:towardId 列举所有 holder", async () => {
    reputationStore.setReputation(GIVER, WARY, -30);
    const res = await request(app).get(`/api/reputation/${WARY}`);
    expect(res.status).toBe(200);
    expect(res.body.reputations.some((r: { holderId: string }) => r.holderId === GIVER)).toBe(true);
  });
});

describe("委托门控（低声望拒绝帮你）", () => {
  it("戒备(≤-25)接取者 → 409 low_reputation，进度不变（仍未接）", async () => {
    reputationStore.setReputation(GIVER, WARY, -30);
    setControlledBy(WARY, "player");
    const before = questStore.getProgress(fetchQid, WARY);
    const res = await request(app).post("/api/quest/accept").send({ questId: fetchQid, characterId: WARY });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("low_reputation");
    expect(questStore.getProgress(fetchQid, WARY)).toEqual(before); // 仍为 null（隐式 offered）
  });

  it("陌生(0 声望)接取者 → 照常成功（Phase 7 接取流程不变）", async () => {
    reputationStore.setReputation(GIVER, STRANGER, 0);
    setControlledBy(STRANGER, "player");
    const res = await request(app).post("/api/quest/accept").send({ questId: fetchQid, characterId: STRANGER });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(questStore.getProgress(fetchQid, STRANGER)?.status).toBe("accepted");
  });

  it("门控只在边界以下触发：-24（neutral）仍可接", async () => {
    reputationStore.setReputation(GIVER, WARY, -24);
    setControlledBy(WARY, "player");
    const res = await request(app).post("/api/quest/accept").send({ questId: fetchQid, characterId: WARY });
    expect(res.status).toBe(200);
    expect(questStore.getProgress(fetchQid, WARY)?.status).toBe("accepted");
  });
});
