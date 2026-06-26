import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { runOfflineSimulation, REPO_ROOT } from "./helpers/world-harness.js";

// WX-HARNESS-REQ-004 / WX-HARNESS-TEST-004 — 内置世界加载 + N=5 tick 离线基线。
// WX-HARNESS-AC-004：同世界 + 同 seed/替身两次运行，N=5 tick 的事件序列与角色快照
// 逐字段一致；基线写入 evidence/phase-0/baseline/baseline.json，之后作回归对照。
//
// 用 WX_BASELINE_REWRITE=1（见 scripts/harness/make-baseline.mjs）可强制刷新基线。

const TICKS = 5;
const SEED = 12345;
const BASELINE_PATH = path.join(
  REPO_ROOT,
  "evidence",
  "phase-0",
  "baseline",
  "baseline.json",
);

describe("离线基线：内置世界 N=5 tick 确定性", () => {
  it("两次运行逐字段一致，并对照/写入 baseline.json", async () => {
    const a = await runOfflineSimulation({ ticks: TICKS, seed: SEED });
    const b = await runOfflineSimulation({ ticks: TICKS, seed: SEED });

    // 离线零网络。
    expect(a.fetchCalls).toBe(0);
    expect(b.fetchCalls).toBe(0);

    // 两次运行逐字段一致（事件序列 + 角色快照）。
    expect(b.events).toEqual(a.events);
    expect(b.characters).toEqual(a.characters);

    const current = { events: a.events, characters: a.characters };
    const baseline = {
      world: "baseline-world",
      ticks: TICKS,
      seed: SEED,
      eventCount: a.events.length,
      ...current,
    };

    const rewrite = process.env.WX_BASELINE_REWRITE === "1";
    if (fs.existsSync(BASELINE_PATH) && !rewrite) {
      const saved = JSON.parse(fs.readFileSync(BASELINE_PATH, "utf-8"));
      // 回归对照：当前运行必须与已提交基线逐字段一致。
      expect(current).toEqual({ events: saved.events, characters: saved.characters });
    } else {
      fs.mkdirSync(path.dirname(BASELINE_PATH), { recursive: true });
      fs.writeFileSync(
        BASELINE_PATH,
        JSON.stringify(baseline, null, 2) + "\n",
        "utf-8",
      );
    }
  });
});
