import { describe, it, expect } from "vitest";
import {
  seamGenerationOrder,
  generateSeamlessQuad,
  extractEdgeStrip,
} from "../generators/map/src/seam-conditioning.mjs";

// WX-MAP-REQ-009 / WX-GEN-TEST-009 — 无缝条件生成编排：顺序 / 参考条 / 重出 / 降级 / 边条裁切。

describe("seamGenerationOrder：顺序 + 已生成邻块对位", () => {
  const order = seamGenerationOrder();

  it("严格 (0,0)→(0,1)→(1,0)→(1,1)，首块无邻", () => {
    expect(order.map((o) => o.id)).toEqual(["q_0_0", "q_0_1", "q_1_0", "q_1_1"]);
    expect(order[0].first).toBe(true);
    expect(order[0].neighbors).toHaveLength(0);
  });

  it("每个非首块只引用已生成的邻块，取邻块朝向本块那条边", () => {
    const byId = new Map(order.map((o) => [o.id, o]));
    // q_0_1：西邻 q_0_0 → 取邻块 east 边。
    expect(byId.get("q_0_1")!.neighbors).toEqual([
      { id: "q_0_0", dir: "west", neighborEdgeSide: "east" },
    ]);
    // q_1_0：北邻 q_0_0 → 取邻块 south 边。
    expect(byId.get("q_1_0")!.neighbors).toEqual([
      { id: "q_0_0", dir: "north", neighborEdgeSide: "south" },
    ]);
    // q_1_1：西邻 q_1_0(east) + 北邻 q_0_1(south)。
    expect(byId.get("q_1_1")!.neighbors).toEqual([
      { id: "q_1_0", dir: "west", neighborEdgeSide: "east" },
      { id: "q_0_1", dir: "north", neighborEdgeSide: "south" },
    ]);
  });
});

describe("generateSeamlessQuad：编排 + 参考条 + 重出 + 降级", () => {
  it("严格顺序、首块走 genFirst、其余走 conditionNext 且收到全部已生成邻块参考条", async () => {
    const genFirstCalls: string[] = [];
    const conditionCalls: Array<{ id: string; refIds: string[] }> = [];
    const results = await generateSeamlessQuad({
      genFirst: async (block) => {
        genFirstCalls.push(block.id);
        return Buffer.from(`first-${block.id}`);
      },
      conditionNext: async (block, refs) => {
        conditionCalls.push({ id: block.id, refIds: refs.map((r: { id: string }) => r.id) });
        return Buffer.from(`cond-${block.id}`);
      },
      reviewSeam: async () => ({ pass: true }),
      extractStrip: async (_buf: Buffer, side: string) => Buffer.from(side),
      maxAttempts: 3,
    });

    expect(genFirstCalls).toEqual(["q_0_0"]);
    expect(conditionCalls.map((c) => c.id)).toEqual(["q_0_1", "q_1_0", "q_1_1"]);
    // q_1_1 收到左块与上块两条参考。
    const last = conditionCalls.find((c) => c.id === "q_1_1")!;
    expect(last.refIds.sort()).toEqual(["q_0_1", "q_1_0"]);
    expect(results.size).toBe(4);
    expect(results.get("q_1_1")!.accepted).toBe(true);
  });

  it("接缝审查重出：q_0_1 前两次不对齐 → 恰生成 3 次、采用第 3 版", async () => {
    let q01Gens = 0;
    const results = await generateSeamlessQuad({
      genFirst: async () => Buffer.from("first"),
      conditionNext: async (block) => {
        if (block.id === "q_0_1") {
          q01Gens += 1;
          return Buffer.from(`q01-v${q01Gens}`);
        }
        return Buffer.from(`cond-${block.id}`);
      },
      reviewSeam: async (buf: Buffer) => {
        const s = buf.toString();
        if (s.startsWith("q01-")) {
          const v = Number(s.slice(s.indexOf("v") + 1));
          return v < 3 ? { pass: false, promptAdjustments: `align-${v}` } : { pass: true };
        }
        return { pass: true };
      },
      extractStrip: async (_buf: Buffer, side: string) => Buffer.from(side),
      maxAttempts: 3,
    });
    expect(q01Gens).toBe(3);
    expect(results.get("q_0_1")!.attempts).toBe(3);
    expect(results.get("q_0_1")!.accepted).toBe(true);
    expect(results.get("q_0_1")!.buffer.toString()).toBe("q01-v3");
  });

  it("某块接缝恒不对齐 → 次数==maxAttempts、降级采用最后一版、不抛", async () => {
    let q10Gens = 0;
    const results = await generateSeamlessQuad({
      genFirst: async () => Buffer.from("first"),
      conditionNext: async (block) => {
        if (block.id === "q_1_0") {
          q10Gens += 1;
          return Buffer.from(`q10-v${q10Gens}`);
        }
        return Buffer.from(`cond-${block.id}`);
      },
      reviewSeam: async (buf: Buffer) =>
        buf.toString().startsWith("q10-") ? { pass: false, promptAdjustments: "still-off" } : { pass: true },
      extractStrip: async (_buf: Buffer, side: string) => Buffer.from(side),
      maxAttempts: 3,
    });
    expect(q10Gens).toBe(3);
    expect(results.get("q_1_0")!.attempts).toBe(3);
    expect(results.get("q_1_0")!.accepted).toBe(false);
    expect(results.get("q_1_0")!.buffer.toString()).toBe("q10-v3");
  });
});

describe("extractEdgeStrip：四向边条裁切（注入替身 sharp）", () => {
  function makeFakeSharp(rec: { extract?: Record<string, number> }) {
    return (_buf: Buffer) => {
      const api = {
        async metadata() {
          return { width: 1000, height: 800 };
        },
        extract(region: Record<string, number>) {
          rec.extract = region;
          return api;
        },
        png() {
          return api;
        },
        async toBuffer() {
          return Buffer.from(JSON.stringify(rec.extract));
        },
      };
      return api;
    };
  }

  it("north → 顶部窄条；south → 底部；west → 左侧；east → 右侧", async () => {
    const W = 1000;
    const H = 800;
    const band = Math.round(Math.min(W, H) * 0.12); // 96
    const cases: Array<[string, Record<string, number>]> = [
      ["north", { left: 0, top: 0, width: W, height: band }],
      ["south", { left: 0, top: H - band, width: W, height: band }],
      ["west", { left: 0, top: 0, width: band, height: H }],
      ["east", { left: W - band, top: 0, width: band, height: H }],
    ];
    for (const [side, expected] of cases) {
      const rec: { extract?: Record<string, number> } = {};
      await extractEdgeStrip(Buffer.from("img"), side as never, { sharp: makeFakeSharp(rec) });
      expect(rec.extract, side).toEqual(expected);
    }
  });
});
