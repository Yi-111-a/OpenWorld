// test/brain-routing.test.ts
// WX-BRAIN-REQ-009 / WX-BRAIN-AC-009 — 路由表加载与归一化。
//
// brain-routing.ts 是纯 fs/JSON 工具（不触 DB/引擎），可直接 static-import。
// 用临时目录写 config/brain-routing.json 断言加载/归一化/脱敏/降级默认。

import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  loadBrainRouting,
  normalizeRoutingConfig,
  deterministicDefaultConfig,
  resolveTier,
} from "../server/src/llm/brain-routing.js";

const tmpDirs: string[] = [];

function makeWorldDir(config?: unknown): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-brain-routing-"));
  tmpDirs.push(dir);
  if (config !== undefined) {
    const cfgDir = path.join(dir, "config");
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.writeFileSync(
      path.join(cfgDir, "brain-routing.json"),
      typeof config === "string" ? config : JSON.stringify(config, null, 2),
      "utf-8",
    );
  }
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // 忽略清理失败
    }
  }
});

describe("WX-BRAIN-REQ-009 路由表加载（AC-009）", () => {
  it("合法配置 → 归一化出正确的 tiers/overrides/budget/fallbackChain", () => {
    const worldDir = makeWorldDir({
      tiers: {
        chat: { provider: "ollama", model: "qwen2.5:7b", baseUrl: "http://localhost:11434/v1" },
        deliberate: { provider: "deepseek", model: "deepseek-chat", keyEnv: "DEEPSEEK_API_KEY" },
      },
      taskOverrides: { dialogue_turn: "chat", reflection: "deliberate" },
      npcOverrides: { npc_1: { dialogue_turn: "deliberate" } },
      budget: { dailyYuanCap: 5, onExceed: "degrade" },
      fallbackChain: ["configured", "ollama", "deterministic"],
    });

    const cfg = loadBrainRouting(worldDir);
    expect(cfg.fromFile).toBe(true);
    expect(cfg.tiers.chat.provider).toBe("ollama");
    expect(cfg.tiers.deliberate.provider).toBe("deepseek");
    expect(cfg.tiers.deliberate.keyEnv).toBe("DEEPSEEK_API_KEY");
    expect(cfg.taskOverrides.dialogue_turn).toBe("chat");
    expect(cfg.npcOverrides.npc_1.dialogue_turn).toBe("deliberate");
    expect(cfg.budget.dailyYuanCap).toBe(5);
    expect(cfg.budget.onExceed).toBe("degrade");
    expect(cfg.fallbackChain).toEqual(["configured", "ollama", "deterministic"]);
  });

  it("量化默认值：缺 budget/fallbackChain 时用默认（cap=5、degrade、configured→ollama→deterministic）", () => {
    const worldDir = makeWorldDir({
      tiers: { chat: { provider: "deterministic" } },
    });
    const cfg = loadBrainRouting(worldDir);
    expect(cfg.budget).toEqual({ dailyYuanCap: 5, onExceed: "degrade" });
    expect(cfg.fallbackChain).toEqual(["configured", "ollama", "deterministic"]);
  });

  it("缺文件 → 全 deterministic 默认；resolveTier 对任意 taskType/npc 均解析出 deterministic", () => {
    const worldDir = makeWorldDir(); // 不写配置文件
    const cfg = loadBrainRouting(worldDir);
    expect(cfg.fromFile).toBe(false);
    const t1 = resolveTier(cfg, "dialogue_turn", "npc_1");
    const t2 = resolveTier(cfg, "reflection", null);
    expect(t1.spec.provider).toBe("deterministic");
    expect(t2.spec.provider).toBe("deterministic");
  });

  it("配置里出现明文 apiKey → 加载后被剥离（不出现在返回对象），不抛", () => {
    const worldDir = makeWorldDir({
      tiers: {
        chat: { provider: "deepseek", model: "deepseek-chat", keyEnv: "DEEPSEEK_API_KEY", apiKey: "sk-LEAKED-SECRET" },
      },
    });
    const cfg = loadBrainRouting(worldDir);
    const serialized = JSON.stringify(cfg);
    expect(serialized).not.toContain("sk-LEAKED-SECRET");
    expect(serialized).not.toContain("apiKey");
    // keyEnv 引用保留。
    expect(cfg.tiers.chat.keyEnv).toBe("DEEPSEEK_API_KEY");
  });

  it("解析失败（非法 JSON）→ 回落 deterministic 默认，不抛", () => {
    const worldDir = makeWorldDir("{ this is not valid json ]]]");
    const cfg = loadBrainRouting(worldDir);
    expect(cfg.fromFile).toBe(false);
    expect(resolveTier(cfg, "anything").spec.provider).toBe("deterministic");
  });

  it("schema 非法（tiers 全无合法 provider）→ deterministic 默认", () => {
    const cfg = normalizeRoutingConfig({ tiers: { bad: { provider: "no-such-provider" } } });
    expect(cfg.fromFile).toBe(false);
    expect(cfg.tiers.deterministic.provider).toBe("deterministic");
  });

  it("resolveTier 优先级：npcOverrides > taskOverrides > 首个 tier", () => {
    const cfg = normalizeRoutingConfig({
      tiers: { chat: { provider: "deterministic" }, deliberate: { provider: "deterministic", model: "big" } },
      taskOverrides: { dialogue_turn: "chat" },
      npcOverrides: { vip: { dialogue_turn: "deliberate" } },
    });
    expect(resolveTier(cfg, "dialogue_turn", "vip").tierName).toBe("deliberate");
    expect(resolveTier(cfg, "dialogue_turn", "someone").tierName).toBe("chat");
    // 无覆盖的 taskType → 首个 tier。
    expect(resolveTier(cfg, "unknown_task").tierName).toBe("chat");
  });

  it("deterministicDefaultConfig 自洽（fromFile=false，含 deterministic tier）", () => {
    const cfg = deterministicDefaultConfig();
    expect(cfg.fromFile).toBe(false);
    expect(cfg.tiers.deterministic.provider).toBe("deterministic");
    expect(cfg.fallbackChain[cfg.fallbackChain.length - 1]).toBe("deterministic");
  });
});
