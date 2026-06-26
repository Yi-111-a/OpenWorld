import { describe, it, expect, beforeAll, afterAll } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import request from "supertest";
import { initDatabase, closeDb } from "../server/src/store/db.js";
import { reloadConfigs } from "../server/src/utils/config-loader.js";
import {
  getCharacterPosition,
  __resetControlColumnCacheForTests,
} from "../server/src/store/character-state-store.js";
import { resetWalkabilityCacheForTests } from "../server/src/api/walkability.js";
import { WorldManager } from "../server/src/core/world-manager.js";
import { CharacterManager } from "../server/src/core/character-manager.js";
import { appContext } from "../server/src/services/app-context.js";
import controlRouter from "../server/src/api/routes/control.js";
import moveSelfRouter from "../server/src/api/routes/move-self.js";

// WX-MOVE-REQ-004 / WX-MOVE-TEST-004 — 像素坐标持久化 + move-self 校验落库 + 重启恢复。
// WX-MOVE-AC-004：move 后 x/y 更新为校验过的可走坐标；重启后同坐标恢复；非法坐标被拒绝、
// 保留上一个合法坐标。同时守 WX-SEC-REQ-001：玩家输入经校验路径落库。

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WORLD_DIR = path.join(REPO_ROOT, "test", "fixtures", "baseline-world");

const WALKABLE = { x: 400, y: 300 }; // gx50,gy37 -> 可走
const BLOCKED = { x: 40, y: 40 }; // gx5,gy5 -> 阻挡块
const OUT_OF_BOUNDS = { x: 999999, y: 10 };

let app: express.Express;
let dbDir: string;
let dbPath: string;

function buildApp(): express.Express {
  const a = express();
  a.use(express.json());
  a.use("/api", controlRouter);
  a.use("/api", moveSelfRouter);
  return a;
}

beforeAll(() => {
  dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-moveself-"));
  dbPath = path.join(dbDir, "test.db");

  initDatabase(dbPath);
  reloadConfigs();
  __resetControlColumnCacheForTests();
  resetWalkabilityCacheForTests();

  const wm = new WorldManager();
  wm.initialize(WORLD_DIR);
  const cm = new CharacterManager(wm);
  cm.initialize();
  appContext.worldManager = wm;
  appContext.characterManager = cm;

  app = buildApp();
});

afterAll(() => {
  closeDb();
  fs.rmSync(dbDir, { recursive: true, force: true });
});

describe("move-self 校验落库", () => {
  it("未接管时拒绝同步位置（409）", async () => {
    const res = await request(app)
      .post("/api/move-self")
      .send({ characterId: "laozhang", ...WALKABLE });
    expect(res.status).toBe(409);
    expect(getCharacterPosition("laozhang")).toBeNull();
  });

  it("接管后可走坐标被接受并落库", async () => {
    await request(app).post("/api/control").send({ characterId: "laozhang" });
    const res = await request(app)
      .post("/api/move-self")
      .send({ characterId: "laozhang", ...WALKABLE });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, x: WALKABLE.x, y: WALKABLE.y });
    expect(getCharacterPosition("laozhang")).toEqual(WALKABLE);
  });

  it("阻挡坐标被拒绝（422），保留上一个合法坐标", async () => {
    const res = await request(app)
      .post("/api/move-self")
      .send({ characterId: "laozhang", ...BLOCKED });
    expect(res.status).toBe(422);
    expect(res.body.position).toEqual(WALKABLE);
    expect(getCharacterPosition("laozhang")).toEqual(WALKABLE);
  });

  it("越界坐标被拒绝（422）", async () => {
    const res = await request(app)
      .post("/api/move-self")
      .send({ characterId: "laozhang", ...OUT_OF_BOUNDS });
    expect(res.status).toBe(422);
    expect(getCharacterPosition("laozhang")).toEqual(WALKABLE);
  });

  it("非整数坐标返回 400", async () => {
    const res = await request(app)
      .post("/api/move-self")
      .send({ characterId: "laozhang", x: 400.5, y: 300 });
    expect(res.status).toBe(400);
  });

  it("重启（关库再开库）后从持久化坐标恢复（±0）", async () => {
    // 模拟服务端重启：关闭并以同一文件重新打开数据库连接。
    closeDb();
    initDatabase(dbPath);

    const restored = getCharacterPosition("laozhang");
    expect(restored).toEqual(WALKABLE);
  });
});
