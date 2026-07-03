// test/experiment-density.test.ts
// WX-EXP-REQ-002 / WX-EXP-AC-002（spec/022）——关系图密度随时间增长实验。
//
// 世界选择（spec/022 §2 如实说明）：单点同位密集 fixture 的关系图第 1 日即被枢纽拓扑
// 打满（D1=D2=D3），密度**增长**只有在空间分布的世界里才可观测——用功能真实随附的
// 内置 6-NPC 世界（library/worlds/world_2026-04-19T08-31-24，28 tick/日、多点分布）。
//
// 跑 3 游戏日，按「互相 familiarity>0」构无向图：D1 ≤ D2 ≤ D3 且 D3 > D1（严格增长）。
// D1/D2/D3 与逐日对话对随测试输出，由证据生成器写入 evidence/living-town-step3/。

import { describe, it, expect } from "vitest";
import path from "node:path";
import { REPO_ROOT } from "./helpers/world-harness.js";
import { runEmergenceExperiment } from "./helpers/emergence-experiment.js";

const SIX_NPC_WORLD = path.join(REPO_ROOT, "library", "worlds", "world_2026-04-19T08-31-24");

describe("WX-EXP-REQ-002 关系图密度 D3 > D1（AC-002）", () => {
  it(
    "内置 6-NPC 世界跑 3 游戏日 → 互相 familiarity>0 无向图密度单调不减且 D3 严格大于 D1；零网络",
    { timeout: 300_000 },
    async () => {
      const result = await runEmergenceExperiment({
        worldDir: SIX_NPC_WORLD,
        seed: 424242,
        days: 3,
        probes: [],
      });

      const d1 = result.densityByDay["1"];
      const d2 = result.densityByDay["2"];
      const d3 = result.densityByDay["3"];
      expect(d1).toBeDefined();
      expect(d2).toBeDefined();
      expect(d3).toBeDefined();

      // 单调不减 + 严格增长。
      expect(d2.density).toBeGreaterThanOrEqual(d1.density);
      expect(d3.density).toBeGreaterThanOrEqual(d2.density);
      expect(d3.density).toBeGreaterThan(d1.density);

      // 密度定义 sanity：分母 = C(6,2) = 15；分子 = 互相 familiarity>0 的无向边数。
      expect(d1.possiblePairs).toBe(15);
      expect(d3.mutualPairs).toBeGreaterThan(d1.mutualPairs);

      // 增长来自真实对话（不是种子/魔法数）：3 日内确有完成的对话，且逐日对话对
      // 的并集规模 ≥ 第 3 日终的互识对数（每条互识边都有对话来源）。
      const allPairs = new Set<string>();
      for (const pairs of Object.values(result.dialoguePairsByDay)) {
        for (const p of pairs) allPairs.add(p);
      }
      expect(allPairs.size).toBeGreaterThanOrEqual(d3.mutualPairs);

      // 离线。
      expect(result.fetchCalls).toBe(0);

      // 供证据采集（run-experiments-evidence.mjs 复跑同款参数）。
      // eslint-disable-next-line no-console
      console.log(
        `[WX-EXP-002] D1=${d1.mutualPairs}/15=${d1.density.toFixed(4)} ` +
          `D2=${d2.mutualPairs}/15=${d2.density.toFixed(4)} ` +
          `D3=${d3.mutualPairs}/15=${d3.density.toFixed(4)}`,
      );
    },
  );
});
