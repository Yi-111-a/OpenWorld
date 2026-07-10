// test/character-sprite-job.test.ts
// WX-ADDCHAR-REQ-004（spec/032 §4）—— 角色创建后异步生成精灵图 + 状态查询。
//
// 覆盖 AC-004a~e：
//   a) 假 spawnFn exit 0 → generating -> done
//   b) 假 spawnFn exit 1 → failed，error 非空
//   c) 无图像 key → 从不调用 spawnFn，直接 failed；POST /api/characters 响应体 spriteJob:"skipped"
//   d) spritesheet.png 已存在于磁盘、内存表无记录 → GET sprite-status 返回 done（不是 none）
//   e) 目标角色不存在 → GET sprite-status 404
//
// 真实子进程/真实网络请求从不在测试中执行——全部用注入的假 spawnFn（EventEmitter 风格）。

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import express from "express";
import request from "supertest";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  bootstrapOfflineWorld,
  REPO_ROOT,
  type OfflineWorld,
} from "./helpers/world-harness.js";
import { createAddCharWorldDir } from "./helpers/addchar-world.js";
import type { CharacterProfile } from "../server/src/types/character.js";
import type { SpawnedProcessLike } from "../server/src/services/character-sprite-job.js";

function serverUrl(rel: string): string {
  return pathToFileURL(path.join(REPO_ROOT, "server", "src", rel)).href;
}

/**
 * 造一个 EventEmitter 风格的假 ChildProcess：满足 SpawnedProcessLike（`.on('exit', cb)` +
 * 可选 `.stderr.on('data', cb)`）。`exit` 事件延后到下一个 microtask/宏任务触发，确保
 * triggerSpriteGeneration 内部先完成监听器注册（镜像真实子进程"总是异步退出"的时序），
 * 而不是真实等待——立即 emit（setImmediate），测试里 `await flushAsync()` 一次即可看到结果。
 */
function makeFakeSpawn(exitCode: number, stderrChunk?: string) {
  const calls: Array<{ command: string; args: string[] }> = [];
  const fn = (command: string, args: string[]): SpawnedProcessLike => {
    calls.push({ command, args });
    const emitter = new EventEmitter();
    const stderr = new EventEmitter();
    const proc = Object.assign(emitter, { stderr }) as unknown as SpawnedProcessLike & EventEmitter;
    setImmediate(() => {
      if (stderrChunk) stderr.emit("data", Buffer.from(stderrChunk));
      emitter.emit("exit", exitCode, null);
    });
    return proc;
  };
  return { fn, calls };
}

function flushAsync(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function buildTestProfile(id: string, overrides: Partial<CharacterProfile> = {}): CharacterProfile {
  return {
    id,
    name: overrides.name ?? "测试角色",
    role: overrides.role ?? "游方郎中",
    nickname: overrides.name ?? "测试角色",
    startPosition: "main_area",
    appearanceHint: overrides.appearanceHint ?? "布衣，背药箱",
    coreMotivation: "四处行医",
    coreValues: [],
    speakingStyle: "温和",
    fears: [],
    preferredLocations: [],
    preferredActivities: [],
    socialStyle: "extrovert",
    extraversionLevel: 0.5,
    intuitionLevel: 0.5,
    skills: [],
    writeDiary: false,
    fourthWallCandidate: false,
    tags: [],
    initialMemories: [],
    ...overrides,
  } as CharacterProfile;
}

describe("WX-ADDCHAR-REQ-004 — 精灵图异步生成（单元级：triggerSpriteGeneration / getSpriteJobStatus）", () => {
  let worldDir: string;
  const ORIGINAL_APIMART_KEY = process.env.APIMART_API_KEY;
  const ORIGINAL_IMAGE_GEN_KEY = process.env.IMAGE_GEN_API_KEY;

  let spriteJob: typeof import("../server/src/services/character-sprite-job.js");

  beforeAll(async () => {
    spriteJob = await import(serverUrl("services/character-sprite-job.ts"));
  });

  beforeEach(() => {
    worldDir = createAddCharWorldDir();
    spriteJob.__resetSpriteJobsForTests();
  });

  afterEach(() => {
    fs.rmSync(worldDir, { recursive: true, force: true });
    if (ORIGINAL_APIMART_KEY === undefined) delete process.env.APIMART_API_KEY;
    else process.env.APIMART_API_KEY = ORIGINAL_APIMART_KEY;
    if (ORIGINAL_IMAGE_GEN_KEY === undefined) delete process.env.IMAGE_GEN_API_KEY;
    else process.env.IMAGE_GEN_API_KEY = ORIGINAL_IMAGE_GEN_KEY;
  });

  it("AC-004a — 假 spawnFn exit 0 → generating 然后 done", async () => {
    process.env.APIMART_API_KEY = "test-key";
    delete process.env.IMAGE_GEN_API_KEY;
    const profile = buildTestProfile("npc_sprite_a");
    const { fn: spawnFn, calls } = makeFakeSpawn(0);

    spriteJob.triggerSpriteGeneration({ worldDir, profile, spawnFn });

    // 同步返回后立即应处于 generating（真实行为：spawn 已发起，尚未 exit）。
    expect(spriteJob.getSpriteJobStatus("npc_sprite_a")).toEqual({ status: "generating" });
    expect(calls.length).toBe(1);
    expect(calls[0].args).toContain("--id");
    expect(calls[0].args).toContain("npc_sprite_a");
    expect(calls[0].args).toContain("--world-dir");
    expect(calls[0].args).toContain(worldDir);

    await flushAsync();

    expect(spriteJob.getSpriteJobStatus("npc_sprite_a")).toEqual({ status: "done" });
  });

  it("AC-004b — 假 spawnFn exit 1 → failed，error 非空（来自 stderr）", async () => {
    process.env.APIMART_API_KEY = "test-key";
    const profile = buildTestProfile("npc_sprite_b");
    const { fn: spawnFn } = makeFakeSpawn(1, "APIMart 429 rate limited");

    spriteJob.triggerSpriteGeneration({ worldDir, profile, spawnFn });
    expect(spriteJob.getSpriteJobStatus("npc_sprite_b").status).toBe("generating");

    await flushAsync();

    const status = spriteJob.getSpriteJobStatus("npc_sprite_b");
    expect(status.status).toBe("failed");
    expect(typeof status.error).toBe("string");
    expect((status.error ?? "").length).toBeGreaterThan(0);
    expect(status.error).toContain("429");
  });

  it("AC-004c — hasSpriteImageKey() 为 false → 从不调用 spawnFn，状态直接 failed", async () => {
    delete process.env.APIMART_API_KEY;
    delete process.env.IMAGE_GEN_API_KEY;
    expect(spriteJob.hasSpriteImageKey()).toBe(false);

    const profile = buildTestProfile("npc_sprite_c");
    const { fn: spawnFn, calls } = makeFakeSpawn(0);

    spriteJob.triggerSpriteGeneration({ worldDir, profile, spawnFn });

    await flushAsync();

    expect(calls.length).toBe(0);
    const status = spriteJob.getSpriteJobStatus("npc_sprite_c");
    expect(status.status).toBe("failed");
    expect((status.error ?? "").length).toBeGreaterThan(0);
  });
});

describe("WX-ADDCHAR-REQ-004 — GET /:id/sprite-status + POST /api/characters spriteJob 字段（HTTP 级）", () => {
  let worldDir: string;
  let world: OfflineWorld;
  let app: express.Express;
  const ORIGINAL_APIMART_KEY = process.env.APIMART_API_KEY;
  const ORIGINAL_IMAGE_GEN_KEY = process.env.IMAGE_GEN_API_KEY;
  const ORIGINAL_BRAIN_GATE = process.env.WX_AGENT_BRAIN;

  beforeAll(async () => {
    process.env.WX_AGENT_BRAIN = "1";
    worldDir = createAddCharWorldDir();
    world = await bootstrapOfflineWorld({ worldDir });

    const appCtx = (await import(serverUrl("services/app-context.ts"))).appContext;
    appCtx.worldManager = world.worldManager;
    appCtx.characterManager = world.characterManager;
    appCtx.getWorldDir = () => worldDir;
    appCtx.eventBus = new (await import("node:events")).EventEmitter();

    const relationshipListener = await import(serverUrl("simulation/relationship-listener.ts"));
    relationshipListener.__resetListenerRegistrationForTests();

    const { default: charactersRouter } = await import(serverUrl("api/routes/characters.ts"));
    app = express();
    app.use(express.json());
    app.use("/api/characters", charactersRouter);
  });

  afterAll(() => {
    world.teardown();
    fs.rmSync(worldDir, { recursive: true, force: true });
    if (ORIGINAL_BRAIN_GATE === undefined) delete process.env.WX_AGENT_BRAIN;
    else process.env.WX_AGENT_BRAIN = ORIGINAL_BRAIN_GATE;
  });

  afterEach(() => {
    if (ORIGINAL_APIMART_KEY === undefined) delete process.env.APIMART_API_KEY;
    else process.env.APIMART_API_KEY = ORIGINAL_APIMART_KEY;
    if (ORIGINAL_IMAGE_GEN_KEY === undefined) delete process.env.IMAGE_GEN_API_KEY;
    else process.env.IMAGE_GEN_API_KEY = ORIGINAL_IMAGE_GEN_KEY;
  });

  it("AC-004e — 目标角色 id 不存在 → GET sprite-status 404", async () => {
    const res = await request(app).get("/api/characters/npc_does_not_exist/sprite-status");
    expect(res.status).toBe(404);
  });

  it("AC-004d — spritesheet.png 已存在于磁盘、内存表无记录 → 返回 done（不是 none）", async () => {
    // char_a 是 addchar-world.ts 里预置的既有角色（模拟"服务器重启后查询一个早先构建时
    // 就有精灵图的既有角色"——内存 job 表干干净净，从未调用过 triggerSpriteGeneration）。
    const spriteDir = path.join(worldDir, "characters", "char_a");
    fs.mkdirSync(spriteDir, { recursive: true });
    fs.writeFileSync(path.join(spriteDir, "spritesheet.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    const res = await request(app).get("/api/characters/char_a/sprite-status");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "done" });
  });

  it("查无磁盘文件、内存表也无记录 → 返回 none", async () => {
    const res = await request(app).get("/api/characters/char_b/sprite-status");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "none" });
  });

  it("AC-004c（HTTP 级）— 无图像 key 时 POST /api/characters 响应体 spriteJob:'skipped'，不触发精灵生成", async () => {
    delete process.env.APIMART_API_KEY;
    delete process.env.IMAGE_GEN_API_KEY;

    const res = await request(app)
      .post("/api/characters")
      .send({ blurb: "一个刚到镇上、沉默寡言的铁匠" });

    expect(res.status).toBe(201);
    expect(res.body.spriteJob).toBe("skipped");

    const statusRes = await request(app).get(`/api/characters/${res.body.id}/sprite-status`);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.status).toBe("failed");
    expect((statusRes.body.error ?? "").length).toBeGreaterThan(0);
  });
});
