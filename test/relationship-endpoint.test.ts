// test/relationship-endpoint.test.ts
// WX-REL-REQ-005 / WX-REL-AC-005 — 只读 API GET /api/relationships。

import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { EventEmitter } from "node:events";
import { initDatabase, closeDb } from "../server/src/store/db.js";
import { appendEvent } from "../server/src/store/event-store.js";
import { generateId } from "../server/src/utils/id-generator.js";
import { appContext } from "../server/src/services/app-context.js";
import { __resetListenerRegistrationForTests } from "../server/src/simulation/relationship-listener.js";
import type { SimulationEvent } from "../server/src/types/index.js";

const ORIGINAL_GATE = process.env.WX_AGENT_BRAIN;
const originalGetWorldDir = appContext.getWorldDir.bind(appContext);
const originalEventBus = appContext.eventBus;
const originalWorldManager = appContext.worldManager;

let app: express.Express;
let worldDir: string;
let dbPath: string;

function dialogueCompleteEvent(a: string, b: string, day = 1, tick = 0): SimulationEvent {
  return {
    id: generateId(),
    gameDay: day,
    gameTick: tick,
    type: "dialogue",
    actorId: a,
    targetId: b,
    location: "main_area",
    data: { conversationId: `${a}_${b}_${tick}`, phase: "complete", turns: [], turnIndexStart: 0, isFinal: true, participants: [a, b] },
    tags: ["dialogue"],
  };
}

beforeAll(async () => {
  worldDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-rel-endpoint-"));
  fs.mkdirSync(path.join(worldDir, "config"), { recursive: true });
  fs.writeFileSync(
    path.join(worldDir, "config", "relationships.json"),
    JSON.stringify([{ fromId: "seed_a", toId: "seed_b", label: "熟人", fixed: false, affinity: 10, familiarity: 15 }]),
    "utf-8",
  );

  dbPath = path.join(worldDir, "state.db");
  initDatabase(dbPath);

  appContext.getWorldDir = () => worldDir;
  appContext.eventBus = new EventEmitter();
  appContext.worldManager = { getCurrentTime: () => ({ day: 1, tick: 0 }) } as any;

  __resetListenerRegistrationForTests();
  // 动态 import：确保模块级 registerRelationshipListener(appContext.eventBus) 用的是我们替换后的 eventBus。
  const relationshipsRouter = (await import("../server/src/api/routes/relationships.js")).default;

  app = express();
  app.use(express.json());
  app.use("/api", relationshipsRouter);
});

afterAll(() => {
  appContext.getWorldDir = originalGetWorldDir;
  appContext.eventBus = originalEventBus;
  appContext.worldManager = originalWorldManager;
  closeDb();
  try {
    fs.rmSync(worldDir, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
  if (ORIGINAL_GATE === undefined) delete process.env.WX_AGENT_BRAIN;
  else process.env.WX_AGENT_BRAIN = ORIGINAL_GATE;
});

describe("门控关 — 空数组", () => {
  beforeEach(() => {
    delete process.env.WX_AGENT_BRAIN;
  });

  it("即使 events 表里有 dialogue complete 事件，GET /api/relationships 仍返回 []", async () => {
    appendEvent(dialogueCompleteEvent("gate_a", "gate_b"));
    const res = await request(app).get("/api/relationships");
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });
});

describe("门控开 — 种子 + 事件派生边", () => {
  beforeEach(() => {
    process.env.WX_AGENT_BRAIN = "1";
  });

  it("返回种子对 + 事件派生对，数值符合规则", async () => {
    // 直接落库（模拟玩家路径，不经 tick_events）。
    appendEvent(dialogueCompleteEvent("player_x", "npc_y"));

    const res = await request(app).get("/api/relationships");
    expect(res.status).toBe(200);
    const edges: Array<{ from: string; to: string; affinity: number; familiarity: number; label: string; labelIsFixed: boolean }> = res.body;

    const seedEdge = edges.find((e) => e.from === "seed_a" && e.to === "seed_b");
    expect(seedEdge).toMatchObject({ affinity: 10, familiarity: 15, label: "熟人", labelIsFixed: false });

    const derivedEdge = edges.find((e) => e.from === "player_x" && e.to === "npc_y");
    expect(derivedEdge).toMatchObject({ affinity: 2, familiarity: 1 });
  });

  it("两次连续 GET → 第二次不重复累积（水位线 + 去重生效）", async () => {
    appendEvent(dialogueCompleteEvent("repeat_a", "repeat_b"));
    await request(app).get("/api/relationships");
    const res2 = await request(app).get("/api/relationships");
    const edge = (res2.body as Array<{ from: string; to: string; affinity: number }>).find(
      (e) => e.from === "repeat_a" && e.to === "repeat_b",
    );
    expect(edge?.affinity).toBe(2); // 不是 4
  });
});
