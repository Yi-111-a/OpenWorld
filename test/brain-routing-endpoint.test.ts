// test/brain-routing-endpoint.test.ts
// WX-BRAIN-REQ-012 / WX-BRAIN-AC-012 — 热切换 god 端点 GET/POST /api/god/brain-routing。
//
// 静态 import 模式（不触 prompt 模板，无需 chdir）：mount god 路由，temp worldDir 承接读写。
// 断言：POST 合法→写文件+生效；POST 非法→400 且文件不动；GET 脱敏（不回显 env key 值）；
// 写回文件不含明文 apiKey。

import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { initDatabase, closeDb } from "../server/src/store/db.js";
import { appContext } from "../server/src/services/app-context.js";
import godRouter from "../server/src/api/routes/god.js";
import { loadBrainRouting, brainRoutingConfigPath } from "../server/src/llm/brain-routing.js";

const SECRET_ENV = "WX_TEST_ENDPOINT_KEY";
let app: express.Express;
let worldDir: string;
const originalGetWorldDir = appContext.getWorldDir.bind(appContext);

beforeAll(() => {
  initDatabase(":memory:");
  worldDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-brain-endpoint-"));
  // 让 god 路由把配置读写到我们的 temp worldDir。
  appContext.getWorldDir = () => worldDir;

  app = express();
  app.use(express.json());
  app.use("/api/god", godRouter);
});

afterAll(() => {
  appContext.getWorldDir = originalGetWorldDir;
  closeDb();
  try {
    fs.rmSync(worldDir, { recursive: true, force: true });
  } catch {
    // 忽略清理失败
  }
});

afterEach(() => {
  delete process.env[SECRET_ENV];
  // 清掉每次可能写入的配置文件。
  try {
    fs.rmSync(brainRoutingConfigPath(worldDir), { force: true });
  } catch {
    // 忽略
  }
});

const VALID_BODY = {
  tiers: {
    chat: { provider: "ollama", model: "qwen2.5:7b", baseUrl: "http://localhost:11434/v1" },
    deliberate: { provider: "deepseek", model: "deepseek-chat", keyEnv: SECRET_ENV },
  },
  taskOverrides: { dialogue_turn: "chat" },
  budget: { dailyYuanCap: 5, onExceed: "degrade" },
  fallbackChain: ["configured", "ollama", "deterministic"],
};

describe("WX-BRAIN-REQ-012 热切换端点（AC-012）", () => {
  it("POST 合法 → 200，写入配置文件，后续 loadBrainRouting 读到新值", async () => {
    const res = await request(app).post("/api/god/brain-routing").send(VALID_BODY);
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);

    const filePath = brainRoutingConfigPath(worldDir);
    expect(fs.existsSync(filePath)).toBe(true);

    const reloaded = loadBrainRouting(worldDir);
    expect(reloaded.fromFile).toBe(true);
    expect(reloaded.tiers.chat.provider).toBe("ollama");
    expect(reloaded.tiers.deliberate.keyEnv).toBe(SECRET_ENV);
    expect(reloaded.taskOverrides.dialogue_turn).toBe("chat");
  });

  it("POST 非法（无合法 tier）→ 400，配置文件不被改动", async () => {
    // 先写一个已知合法配置。
    await request(app).post("/api/god/brain-routing").send(VALID_BODY);
    const filePath = brainRoutingConfigPath(worldDir);
    const before = fs.readFileSync(filePath, "utf-8");

    const res = await request(app)
      .post("/api/god/brain-routing")
      .send({ tiers: { bad: { provider: "not-a-provider" } } });
    expect(res.status).toBe(400);

    const after = fs.readFileSync(filePath, "utf-8");
    expect(after).toBe(before); // 未改动
  });

  it("GET → 返回当前配置且不含任何 env key 明文（即使设置了 process.env[keyEnv]）", async () => {
    process.env[SECRET_ENV] = "sk-SUPER-SECRET-VALUE";
    await request(app).post("/api/god/brain-routing").send(VALID_BODY);

    const res = await request(app).get("/api/god/brain-routing");
    expect(res.status).toBe(200);
    const bodyText = JSON.stringify(res.body);
    // 只回显 keyEnv 名字，绝不回显其值。
    expect(bodyText).toContain(SECRET_ENV);
    expect(bodyText).not.toContain("sk-SUPER-SECRET-VALUE");
    expect(bodyText).not.toContain("apiKey");
  });

  it("写回文件不含明文 apiKey（即使 POST body 里塞了明文 key 也被剥离）", async () => {
    const res = await request(app)
      .post("/api/god/brain-routing")
      .send({
        tiers: {
          chat: { provider: "deepseek", model: "deepseek-chat", keyEnv: SECRET_ENV, apiKey: "sk-INLINE-LEAK" },
        },
      });
    expect(res.status).toBe(200);

    const fileText = fs.readFileSync(brainRoutingConfigPath(worldDir), "utf-8");
    expect(fileText).not.toContain("sk-INLINE-LEAK");
    expect(fileText).not.toContain("apiKey");
    expect(fileText).toContain(SECRET_ENV); // keyEnv 引用保留
  });

  it("无活动世界 → POST 返回 400（getWorldDir 返回 undefined）", async () => {
    appContext.getWorldDir = () => undefined;
    try {
      const res = await request(app).post("/api/god/brain-routing").send(VALID_BODY);
      expect(res.status).toBe(400);
    } finally {
      appContext.getWorldDir = () => worldDir;
    }
  });
});
