import { describe, it, expect } from "vitest";
import {
  designCoordinatedPrompts,
  buildOfflineCoordinatedPrompts,
  styleBible,
} from "../generators/map/src/coordinated-prompts.mjs";
import { FORBIDDEN_TOKENS } from "../generators/map/src/art-directive.mjs";

// WX-GEN-REQ-005 / WX-GEN-TEST-005 — 协调多块提示词：确定性 / 共享画风圣经 / 边缘契约 / 回退。

const world = { worldName: "无缝四方原野", worldDescription: "由四块连续地块拼成的无缝原野" };
const SIDE_WORD: Record<string, string> = { north: "上边", south: "下边", east: "右边", west: "左边" };
const blocks = [
  { id: "q_0_0", name: "西北草甸", seamSides: ["east", "south"], hasRiver: true },
  { id: "q_0_1", name: "东北河渠", seamSides: ["west", "south"], hasRiver: true },
  { id: "q_1_0", name: "西南田垄", seamSides: ["north", "east"], hasRiver: true },
  { id: "q_1_1", name: "东南村集", seamSides: ["north", "west"], hasRiver: true },
];

describe("buildOfflineCoordinatedPrompts：确定性 + 共享画风 + 边缘契约", () => {
  it("长度==N，逐字符一致，非空，无违禁词", () => {
    const a = buildOfflineCoordinatedPrompts(world, blocks);
    const b = buildOfflineCoordinatedPrompts(world, blocks);
    expect(a).toHaveLength(blocks.length);
    expect(a).toEqual(b);
    for (const p of a) {
      expect(p.length).toBeGreaterThan(0);
      for (const tok of FORBIDDEN_TOKENS) expect(p.toLowerCase().includes(tok.toLowerCase())).toBe(false);
    }
  });

  it("所有块共享同一画风圣经子串", () => {
    const prompts = buildOfflineCoordinatedPrompts(world, blocks);
    const bible = styleBible(world);
    // 圣经里取一个稳定标志短语（清洗不影响该子串）。
    const marker = "手绘水彩俯视";
    expect(bible).toContain(marker);
    for (const p of prompts) expect(p).toContain(marker);
  });

  it("每块指令含其每条接缝边的方位词 + 路延续语义", () => {
    const prompts = buildOfflineCoordinatedPrompts(world, blocks);
    blocks.forEach((b, i) => {
      for (const s of b.seamSides) {
        expect(prompts[i], `${b.id} 缺 ${s} 方位词`).toContain(SIDE_WORD[s]);
      }
      expect(prompts[i]).toMatch(/延续/);
      expect(prompts[i]).toContain("主路");
    });
  });
});

describe("designCoordinatedPrompts：在线失败 / 长度不符 → 回退确定性", () => {
  it("注入抛错替身 → 回退确定性、不抛", async () => {
    const offline = buildOfflineCoordinatedPrompts(world, blocks);
    const out = await designCoordinatedPrompts(world, blocks, {
      chatJSON: async () => {
        throw new Error("down");
      },
    });
    expect(out).toEqual(offline);
  });

  it("替身返回长度不符 → 回退确定性", async () => {
    const offline = buildOfflineCoordinatedPrompts(world, blocks);
    const out = await designCoordinatedPrompts(world, blocks, {
      chatJSON: async () => ({ prompts: ["只有一条"] }),
    });
    expect(out).toEqual(offline);
  });

  it("替身返回合法 N 条（含脏违禁词）→ 清洗后无违禁词、长度 N", async () => {
    const out = await designCoordinatedPrompts(world, blocks, {
      chatJSON: async () => ({ prompts: blocks.map((b, i) => `${b.id} 地图 with people 文字 text #${i}`) }),
    });
    expect(out).toHaveLength(blocks.length);
    for (const p of out) for (const tok of FORBIDDEN_TOKENS) expect(p.toLowerCase().includes(tok.toLowerCase())).toBe(false);
  });
});
