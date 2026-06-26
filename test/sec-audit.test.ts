import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";

// WX-SEC-REQ-001 / WX-SEC-TEST-001 — 红线：LLM 输出不直接改权威状态。
// WX-SEC-AC-001：静态扫描 + 关键流程单测断言——决策输出先经 action-executor 校验再落库；
// server/src/store 不依赖 LLM 层。

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STORE_DIR = path.join(REPO_ROOT, "server", "src", "store");

describe("静态审计：store 层不依赖 LLM 层", () => {
  it("server/src/store/*.ts 不 import 任何 llm / decision / dialogue 模块", () => {
    const files = fs.readdirSync(STORE_DIR).filter((f) => f.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(0);

    const offenders: string[] = [];
    const forbidden = /from\s+["'][^"']*(llm|decision-maker|dialogue-generator)[^"']*["']/i;
    for (const f of files) {
      const content = fs.readFileSync(path.join(STORE_DIR, f), "utf-8");
      for (const line of content.split("\n")) {
        if (line.trim().startsWith("import") && forbidden.test(line)) {
          offenders.push(`${f}: ${line.trim()}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("行为审计：LLM 提议的权威状态变化必须经 action-executor 校验", () => {
  it("非法移动提议（违反 anchor/邻接规则）被丢弃，角色位置不变、无事件", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { executeAction } = world.modules.actionExecutor;
      const charId = "laozhang"; // 锚定在 teahouse
      const before = world.characterManager.getState(charId);
      expect(before.location).toBe("teahouse");

      // 模拟「LLM 直接返回的决策」试图把角色移动到主街——必须被规则拦截。
      const llmProposedDecision = {
        actionType: "move_to",
        targetId: "main_area",
        reason: "（LLM 建议）想去主街逛逛",
      };
      const events = executeAction(
        llmProposedDecision,
        charId,
        world.worldManager,
        world.characterManager,
        { day: 1, tick: 0 },
      );

      // 权威状态未被 LLM 输出直接改变。
      expect(events).toHaveLength(0);
      expect(world.characterManager.getState(charId).location).toBe("teahouse");
    } finally {
      world.teardown();
    }
  });

  it("合法决策经校验后才会改权威状态（idle 正向对照）", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const { executeAction } = world.modules.actionExecutor;
      const charId = "xiaoli";
      const events = executeAction(
        { actionType: "idle", targetId: "self", reason: "原地歇一会儿" },
        charId,
        world.worldManager,
        world.characterManager,
        { day: 1, tick: 0 },
      );
      expect(events.length).toBeGreaterThan(0);
      expect(world.characterManager.getState(charId).currentAction).toBe("idle");
    } finally {
      world.teardown();
    }
  });
});
