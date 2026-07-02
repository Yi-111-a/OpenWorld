import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { initDatabase, closeDb } from "../server/src/store/db.js";
import { reloadConfigs } from "../server/src/utils/config-loader.js";
import {
  __resetControlColumnCacheForTests,
  setCharacterMapId,
  getCharacterPosition,
} from "../server/src/store/character-state-store.js";
import { resetWalkabilityCacheForTests } from "../server/src/api/walkability.js";
import { WorldManager } from "../server/src/core/world-manager.js";
import { CharacterManager } from "../server/src/core/character-manager.js";
import { appContext } from "../server/src/services/app-context.js";
import controlRouter from "../server/src/api/routes/control.js";
import moveSelfRouter from "../server/src/api/routes/move-self.js";
import { designMultiMapWorld } from "../orchestrator/src/multi-map-designer.mjs";
import { writeMultiMapWorld } from "../generators/map/src/multi-map-runner.mjs";

// WX-MOVE-REQ-004 / WX-MAP-REQ-* — 回归测试：多地图世界下 /api/move-self 必须按角色**当前所在图**
// 校验 walkable + 边界，不能用（对多地图世界本就推不出来的）全局静态 worldSize/grid。
//
// 历史 bug：move-self.ts 曾用 appContext.worldManager.getWorldSize()（全局静态值，多地图世界下恒为
// null，因为其两条兜底推断路径都只读单图世界的扁平 map/06-final.tmj）+ walkability.ts 曾只读扁平
// map/05-walkable-grid.json（多地图世界实际路径是 map/<mapId>/05-walkable-grid.json）。两者叠加
// 导致真实生成的多地图世界里，被控角色的每一次 WASD 同步都被 422 拒绝——玩家表现为「走着走着卡住」。

let app: express.Express;
let worldDir: string;
const CHAR_ID = "npc_main_street_2"; // 陈阿狗（主街、main_area、自由；沿用 travel.test.ts 同一生成器）

beforeAll(async () => {
  worldDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-moveself-mm-"));
  const design = await designMultiMapWorld("宋朝汴京：主街连衙门");
  await writeMultiMapWorld(design, worldDir);

  initDatabase(":memory:");
  __resetControlColumnCacheForTests();
  resetWalkabilityCacheForTests();
  reloadConfigs();
  const wm = new WorldManager();
  wm.initialize(worldDir);
  const cm = new CharacterManager(wm);
  cm.initialize();
  appContext.worldManager = wm;
  appContext.characterManager = cm;

  app = express();
  app.use(express.json());
  app.use("/api", controlRouter);
  app.use("/api", moveSelfRouter);
});

afterAll(() => {
  closeDb();
  try {
    fs.rmSync(worldDir, { recursive: true, force: true });
  } catch {
    // best effort
  }
});

// 从某图的 05-walkable-grid.json 里挑一个真实可走的内部坐标（远离边界，避免踩到边缘门/墙）。
function findInteriorWalkablePixel(mapId: string): { x: number; y: number } {
  const wg = JSON.parse(
    fs.readFileSync(path.join(worldDir, "map", mapId, "05-walkable-grid.json"), "utf-8"),
  ) as { gridWidth: number; gridHeight: number; tileSize: number; grid: number[][] };
  for (let gy = 15; gy < wg.gridHeight - 15; gy++) {
    for (let gx = 15; gx < wg.gridWidth - 15; gx++) {
      if (wg.grid[gy][gx] === 0) {
        return { x: gx * wg.tileSize + Math.floor(wg.tileSize / 2), y: gy * wg.tileSize + Math.floor(wg.tileSize / 2) };
      }
    }
  }
  throw new Error(`no interior walkable pixel found on map ${mapId}`);
}

describe("move-self 多地图：按角色当前所在图校验 worldSize/walkable-grid", () => {
  it("角色在第二张图（非首图）时，其图内合法可走坐标必须被接受（不得因全局静态值恒 422）", async () => {
    const maps = appContext.worldManager.getMultiMapView().maps;
    expect(maps.length).toBeGreaterThanOrEqual(2);
    const secondMap = maps[1];

    setCharacterMapId(CHAR_ID, secondMap.id);
    await request(app).post("/api/control").send({ characterId: CHAR_ID });

    const target = findInteriorWalkablePixel(secondMap.id);
    const res = await request(app).post("/api/move-self").send({ characterId: CHAR_ID, ...target });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, x: target.x, y: target.y });
    expect(getCharacterPosition(CHAR_ID)).toEqual(target);
  });

  it("同一坐标在另一张图上可能是阻挡格：校验必须用该图自己的网格，不能混用别的图", async () => {
    const maps = appContext.worldManager.getMultiMapView().maps;
    const [firstMap, secondMap] = maps;

    // 先在首图上落一个该图的合法可走坐标。
    setCharacterMapId(CHAR_ID, firstMap.id);
    const onFirst = findInteriorWalkablePixel(firstMap.id);
    const r1 = await request(app).post("/api/move-self").send({ characterId: CHAR_ID, ...onFirst });
    expect(r1.status).toBe(200);

    // 切到第二张图后，第二张图自己的合法可走坐标依然必须被接受（证明校验确实切换到了对应图，
    // 而不是继续沿用首图缓存的网格/尺寸）。
    setCharacterMapId(CHAR_ID, secondMap.id);
    const onSecond = findInteriorWalkablePixel(secondMap.id);
    const r2 = await request(app).post("/api/move-self").send({ characterId: CHAR_ID, ...onSecond });
    expect(r2.status).toBe(200);
    expect(getCharacterPosition(CHAR_ID)).toEqual(onSecond);
  });

  it("越界坐标（超出该图 worldSize）仍被正确拒绝（422），不因多图逻辑放宽边界", async () => {
    const maps = appContext.worldManager.getMultiMapView().maps;
    const secondMap = maps[1];
    setCharacterMapId(CHAR_ID, secondMap.id);
    const ws = secondMap.worldSize!;
    const res = await request(app)
      .post("/api/move-self")
      .send({ characterId: CHAR_ID, x: ws.width + 999, y: 10 });
    expect(res.status).toBe(422);
  });
});
