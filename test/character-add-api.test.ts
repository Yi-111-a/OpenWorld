// test/character-add-api.test.ts
// WX-ADDCHAR-REQ-003（spec/032 §3）—— POST /api/characters 真实 HTTP 请求级测试。
// 沿用 test/activity-label-api.test.ts（把 appContext.worldManager/characterManager 指向
// bootstrapOfflineWorld 的实例，动态 import 路由模块挂到一个临时 express app）与
// test/relationship-endpoint.test.ts（appContext.getWorldDir 覆盖 + eventBus 替换 +
// __resetListenerRegistrationForTests，供 GET /api/relationships 正常工作）两个既有测试
// 文件的 harness 写法，没有发明新模式。

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import request from "supertest";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { EventEmitter } from "node:events";
import { bootstrapOfflineWorld, REPO_ROOT, type OfflineWorld } from "./helpers/world-harness.js";
import { createAddCharWorldDir } from "./helpers/addchar-world.js";

function serverUrl(rel: string): string {
  return pathToFileURL(path.join(REPO_ROOT, "server", "src", rel)).href;
}

const ORIGINAL_BRAIN_GATE = process.env.WX_AGENT_BRAIN;

let worldDir: string;
let world: OfflineWorld;
let app: express.Express;

beforeAll(async () => {
  // GET /api/relationships 的只读关系图端点门控在 WX_AGENT_BRAIN==="1" 时才返回非空数组
  // （见 relationships.ts#isRelationshipSystemEnabled），本测试需要它。
  process.env.WX_AGENT_BRAIN = "1";

  worldDir = createAddCharWorldDir();
  // bootstrapOfflineWorld 内部已把 WX_OFFLINE 设为 "1"（直到 world.teardown() 才恢复），
  // 覆盖了 POST /api/characters 内部 new LLMClient() 的离线判定，全程离线确定性。
  world = await bootstrapOfflineWorld({ worldDir });

  const appCtx = (await import(serverUrl("services/app-context.ts"))).appContext;
  appCtx.worldManager = world.worldManager;
  appCtx.characterManager = world.characterManager;
  appCtx.getWorldDir = () => worldDir;
  appCtx.eventBus = new EventEmitter();

  const relationshipListener = await import(serverUrl("simulation/relationship-listener.ts"));
  relationshipListener.__resetListenerRegistrationForTests();

  const { default: charactersRouter } = await import(serverUrl("api/routes/characters.ts"));
  const { default: relationshipsRouter } = await import(serverUrl("api/routes/relationships.ts"));

  app = express();
  app.use(express.json());
  app.use("/api/characters", charactersRouter);
  app.use("/api", relationshipsRouter);
});

afterAll(() => {
  world.teardown();
  fs.rmSync(worldDir, { recursive: true, force: true });
  if (ORIGINAL_BRAIN_GATE === undefined) delete process.env.WX_AGENT_BRAIN;
  else process.env.WX_AGENT_BRAIN = ORIGINAL_BRAIN_GATE;
});

describe("WX-ADDCHAR-REQ-003 — POST /api/characters", () => {
  it("AC-003b — blurb 缺失/空字符串 → 400，不创建任何角色（无副作用）", async () => {
    const before = world.characterManager.getAllProfiles().length;

    const resEmpty = await request(app).post("/api/characters").send({ blurb: "" });
    expect(resEmpty.status).toBe(400);

    const resMissing = await request(app).post("/api/characters").send({});
    expect(resMissing.status).toBe(400);

    const resWhitespace = await request(app).post("/api/characters").send({ blurb: "   " });
    expect(resWhitespace.status).toBe(400);

    expect(world.characterManager.getAllProfiles().length).toBe(before);
  });

  it("AC-003a — 201 + 新角色 id/name/role + GET /api/characters 可见 + GET /api/relationships 可见", async () => {
    const beforeIds = world.characterManager.getAllProfiles().map((p) => p.id);
    expect(beforeIds.length).toBeGreaterThan(1);

    const res = await request(app)
      .post("/api/characters")
      .send({ blurb: "一个走街串巷、脾气有点暴躁的杂货商人" });

    expect(res.status).toBe(201);
    expect(typeof res.body.id).toBe("string");
    expect(res.body.id.length).toBeGreaterThan(0);
    expect(typeof res.body.name).toBe("string");
    expect(res.body.name.length).toBeGreaterThan(0);
    expect(typeof res.body.role).toBe("string");
    expect(res.body.role.length).toBeGreaterThan(0);

    const newId = res.body.id as string;
    expect(beforeIds).not.toContain(newId);

    // GET /api/characters 能看到新角色。
    const listRes = await request(app).get("/api/characters");
    expect(listRes.status).toBe(200);
    const found = (listRes.body as Array<{ id: string; name: string; role: string }>).find(
      (c) => c.id === newId,
    );
    expect(found).toBeTruthy();
    expect(found?.name).toBe(res.body.name);
    expect(found?.role).toBe(res.body.role);

    // GET /api/relationships 能看到新角色与既有角色的双向关系行。
    const relRes = await request(app).get("/api/relationships");
    expect(relRes.status).toBe(200);
    const edges = relRes.body as Array<{ from: string; to: string }>;
    for (const otherId of beforeIds) {
      expect(edges.some((e) => e.from === newId && e.to === otherId)).toBe(true);
      expect(edges.some((e) => e.from === otherId && e.to === newId)).toBe(true);
    }

    // 落盘确实发生（真实文件系统）。
    const profilePath = path.join(worldDir, "config", "characters", `${newId}.json`);
    expect(fs.existsSync(profilePath)).toBe(true);
    const indexPath = path.join(worldDir, "config", "characters", "characters-index.json");
    const index = JSON.parse(fs.readFileSync(indexPath, "utf-8")) as Array<{ id: string }>;
    expect(index.some((e) => e.id === newId)).toBe(true);
  });

  it("existingFactionIds 非空时，新角色可能挂上一个真实存在的势力 id（不是幻觉出来的）", async () => {
    const res = await request(app)
      .post("/api/characters")
      .send({ blurb: "一个在市集里做买卖的小贩" });

    expect(res.status).toBe(201);
    if (res.body.factionId !== null && res.body.factionId !== undefined) {
      expect(["faction_merchants", "faction_watch"]).toContain(res.body.factionId);
    }
  });
});
