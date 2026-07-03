// test/experiment-bar-night.test.ts
// WX-EXP-REQ-001 / WX-EXP-AC-001（spec/022）——「酒吧之夜」口口相传涌现实验。
//
// 剧本：6 NPC 密集 fixture（单点同位、96 tick/日、multiDay），god/whisper 只给
// 非枢纽 NPC（npc_laozhou）注入带唯一标记串 + tag `exp:bar-night` 的 importance=9 记忆
// → 推进 2 游戏日（确定性八卦兜底沿对话传播）→ 断言扩散（≥3/5 知晓、≥1 人 gen≥2、
// 曲线单调）+ 逐 NPC sandbox-chat 访谈（知晓集合 === 访谈命中集合，双向）
// + 同 seed 两跑结果逐字节一致 + 全程零网络。

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { createMultimapWorldDir } from "./helpers/multimap-world.js";
import {
  runEmergenceExperiment,
  type EmergenceExperimentResult,
} from "./helpers/emergence-experiment.js";

const MARK = "十年陈的女儿红-BARNIGHT-MARK-777";
const TAG = "exp:bar-night";
const INJECTEE = "npc_laozhou";

// 单点同位 → 最近邻择伴按 id 字典序破平 → npc_ahai（字典序最小）成为对话枢纽；
// 注入非枢纽的 npc_laozhou，传播须先一跳进枢纽（gen1）再由枢纽扩散（gen2）。
const CHARS = [
  { id: "npc_laozhou", role: "酒吧老板", mapId: "cell_0_0" },
  { id: "npc_sujie", role: "夜市摊主", mapId: "cell_0_0" },
  { id: "npc_ahai", role: "驳船船工", mapId: "cell_0_0" },
  { id: "npc_chenshu", role: "船坞工头", mapId: "cell_0_0" },
  { id: "npc_xiaoyu", role: "货栈账房", mapId: "cell_0_0" },
  { id: "npc_daniu", role: "码头挑夫", mapId: "cell_0_0" },
];

// 同一 fixture 目录供两跑复用（目录名进入结果的 world 字段——逐字节一致要求同一目录）。
// seed=777：实验参数。选择标准（spec/022 §2 如实说明）：扩散须**部分**渗透（3/5）——
// 全渗透（如 seed=2026 的 5/5）会让访谈的「未知晓者问不出来」负分支变成空断言。
async function runBarNight(worldDir: string): Promise<EmergenceExperimentResult> {
  return runEmergenceExperiment({
    worldDir,
    seed: 777,
    days: 2,
    probes: [
      {
        characterId: INJECTEE,
        content: `昨晚酒吧里来了个神秘客人，留下一坛${MARK}`,
        importance: 9,
        tag: TAG,
      },
    ],
    interview: {
      // 话题词以空白独立成词（sandbox-chat 检索关键词按空白/标点切分，中文整句会切成
      // 长块、与记忆内容零重叠）；但**问题里绝不含完整标记串**——回声回复包含 prompt
      // 全文（含提问本身），断言关键词必须只可能来自记忆块，否则命中即空断言。
      question: "跟你打听个事：昨晚 酒吧 里那位 神秘客人 留下的 女儿红，你听说过吗？",
      keyword: MARK,
    },
  });
}

describe("WX-EXP-REQ-001 「酒吧之夜」口口相传（AC-001）", () => {
  it(
    "注入 1 人 → 2 游戏日 → ≥3/5 知晓且 ≥1 人 gen≥2；访谈命中集合===知晓集合；两跑逐字节一致；零网络",
    { timeout: 300_000 },
    async () => {
      const worldDir = createMultimapWorldDir({ characters: CHARS, multiDay: true });
      try {
        const run1 = await runBarNight(worldDir);

        // ---- 1. 扩散：除注入者外 ≥3 人知晓（5 人中）。
        const diffusion = run1.diffusion[TAG];
        const knowers = diffusion.knownBy.map((k) => k.characterId);
        const nonInjecteeKnowers = knowers.filter((id) => id !== INJECTEE);
        expect(knowers).toContain(INJECTEE);
        expect(nonInjecteeKnowers.length).toBeGreaterThanOrEqual(3);

        // ---- 2. 代际：注入者 gen=0；≥1 人 gen≥2（二手的二手）。
        const injecteeEntry = diffusion.knownBy.find((k) => k.characterId === INJECTEE)!;
        expect(injecteeEntry.generation).toBe(0);
        expect(injecteeEntry.via).toBeNull();
        const secondHand = diffusion.knownBy.filter((k) => k.generation >= 2);
        expect(secondHand.length).toBeGreaterThanOrEqual(1);
        // 溯源合法：每个非注入者的 via 都是已知晓集合内的角色（感染树连通）。
        for (const k of diffusion.knownBy) {
          if (k.characterId === INJECTEE) continue;
          expect(k.generation).toBeGreaterThanOrEqual(1);
          expect(knowers).toContain(k.via);
        }

        // ---- 3. 曲线单调不减，末值 = 知晓人数。
        expect(diffusion.curve.length).toBeGreaterThan(0);
        for (let i = 1; i < diffusion.curve.length; i++) {
          expect(diffusion.curve[i].knownCount).toBeGreaterThanOrEqual(
            diffusion.curve[i - 1].knownCount,
          );
        }
        expect(diffusion.curve[diffusion.curve.length - 1].knownCount).toBe(knowers.length);

        // ---- 4. 访谈（斯坦福范式）：真实 sandbox-chat 路由 + 角色各自的记忆检索。
        // 知晓者问得出来（回复命中标记串）；未知晓者问不出来（隔离没被访谈打破）。
        expect(run1.interviews).toHaveLength(CHARS.length);
        for (const iv of run1.interviews) {
          expect(iv.keywordHit).toBe(knowers.includes(iv.characterId));
        }

        // ---- 5. 确定性：同 seed 完整第二跑，结果 JSON 逐字节一致。
        const run2 = await runBarNight(worldDir);
        expect(JSON.stringify(run2, null, 1)).toBe(JSON.stringify(run1, null, 1));

        // ---- 6. 离线：零网络。
        expect(run1.fetchCalls).toBe(0);
        expect(run2.fetchCalls).toBe(0);

        // 供证据采集。
        // eslint-disable-next-line no-console
        console.log(
          `[WX-EXP-001] knowers=${knowers.length}/6 nonInjectee=${nonInjecteeKnowers.length}/5 ` +
            `gen>=2:${secondHand.length} curve=${JSON.stringify(diffusion.curve)}`,
        );
      } finally {
        fs.rmSync(worldDir, { recursive: true, force: true });
      }
    },
  );
});
