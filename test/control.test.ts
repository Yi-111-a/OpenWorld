import { describe, it, expect, beforeAll, afterAll } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import request from "supertest";
import { initDatabase, closeDb } from "../server/src/store/db.js";
import { reloadConfigs } from "../server/src/utils/config-loader.js";
import { __resetControlColumnCacheForTests } from "../server/src/store/character-state-store.js";
import { WorldManager } from "../server/src/core/world-manager.js";
import { CharacterManager } from "../server/src/core/character-manager.js";
import { appContext } from "../server/src/services/app-context.js";
import controlRouter from "../server/src/api/routes/control.js";

// WX-MOVE-REQ-001 / WX-MOVE-TEST-001 — 接管/释放端点 API 往返。
// WX-MOVE-AC-001：control 后 controlled_by 非空且 GET state 标记被控；release 后清空；
// 非法 characterId 返回结构化 4xx 且不改状态。

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WORLD_DIR = path.join(REPO_ROOT, "test", "fixtures", "baseline-world");

let app: express.Express;

beforeAll(() => {
  initDatabase(":memory:");
  __resetControlColumnCacheForTests();
  reloadConfigs();
  const wm = new WorldManager();
  wm.initialize(WORLD_DIR);
  const cm = new CharacterManager(wm);
  cm.initialize();
  appContext.worldManager = wm;
  appContext.characterManager = cm;

  app = express();
  app.use(express.json());
  app.use("/api", controlRouter);
});

afterAll(() => {
  closeDb();
});

describe("control/release 端点", () => {
  it("control 后该角色被标记被控，GET /api/state 反映", async () => {
    const res = await request(app).post("/api/control").send({ characterId: "laozhang" });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.controlledCharacterId).toBe("laozhang");

    const state = await request(app).get("/api/state");
    expect(state.status).toBe(200);
    expect(state.body.controlledCharacterId).toBe("laozhang");
    const laozhang = state.body.characters.find((c: any) => c.id === "laozhang");
    expect(laozhang.controlledBy).toBe("player");
  });

  it("release 后清空被控标记", async () => {
    await request(app).post("/api/control").send({ characterId: "laozhang" });
    const res = await request(app).post("/api/release").send({ characterId: "laozhang" });
    expect(res.status).toBe(200);

    const state = await request(app).get("/api/state");
    expect(state.body.controlledCharacterId).toBeNull();
    const laozhang = state.body.characters.find((c: any) => c.id === "laozhang");
    expect(laozhang.controlledBy).toBeNull();
  });

  it("MVP 单控：接管另一角色会复位前一个被控角色", async () => {
    await request(app).post("/api/control").send({ characterId: "laozhang" });
    await request(app).post("/api/control").send({ characterId: "xiaoli" });

    const state = await request(app).get("/api/state");
    expect(state.body.controlledCharacterId).toBe("xiaoli");
    const byId = Object.fromEntries(
      state.body.characters.map((c: any) => [c.id, c.controlledBy]),
    );
    expect(byId.xiaoli).toBe("player");
    expect(byId.laozhang).toBeNull();
  });

  it("非法 characterId 返回 404 且不改变控制状态", async () => {
    // 先确立一个已知被控状态
    await request(app).post("/api/control").send({ characterId: "xiaoli" });

    const bad = await request(app).post("/api/control").send({ characterId: "ghost" });
    expect(bad.status).toBe(404);
    expect(bad.body.error).toBeTruthy();

    // 状态未被非法请求改动
    const state = await request(app).get("/api/state");
    expect(state.body.controlledCharacterId).toBe("xiaoli");
  });

  it("缺少 characterId 返回 400", async () => {
    const res = await request(app).post("/api/control").send({});
    expect(res.status).toBe(400);
    expect(res.body.error).toBeTruthy();
  });
});
