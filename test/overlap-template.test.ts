import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  gridSeamGenerationOrder,
  overlapBand,
  resolveOverlapFraction,
  tileId,
} from "../generators/map/src/seam-core.mjs";
import { buildOverlapTemplate } from "../generators/map/src/overlap-template.mjs";
import { seamGenerationOrder } from "../generators/map/src/seam-conditioning.mjs";

// WX-MAP-REQ-009（扩展）/ WX-GEN-TEST-009 — 共享接缝几何核心 + overlap 模板合成（注入 fake sharp）。

describe("gridSeamGenerationOrder(3)：center-out BFS 顺序 + 已生成邻块对位", () => {
  const order = gridSeamGenerationOrder(3);

  it("严格 9 块顺序：种子→环1正交→环1角，且种子无邻、首块标记", () => {
    expect(order.map((o) => o.id)).toEqual([
      "q_1_1", // seed
      "q_0_1",
      "q_1_0",
      "q_1_2",
      "q_2_1", // ring-1 orthogonal (row,col)
      "q_0_0",
      "q_0_2",
      "q_2_0",
      "q_2_2", // corners (row,col)
    ]);
    expect(order[0].first).toBe(true);
    expect(order[0].neighbors).toHaveLength(0);
  });

  it("每个环1正交块恰 1 个已生成邻（种子），dir / neighborEdgeSide 正确", () => {
    const byId = new Map(order.map((o) => [o.id, o]));
    // q_0_1：南邻 q_1_1（种子在其 south）→ 取邻块 north 边。
    expect(byId.get("q_0_1")!.neighbors).toEqual([
      { id: "q_1_1", dir: "south", neighborEdgeSide: "north" },
    ]);
    // q_1_0：东邻 q_1_1 → 取邻块 west 边。
    expect(byId.get("q_1_0")!.neighbors).toEqual([
      { id: "q_1_1", dir: "east", neighborEdgeSide: "west" },
    ]);
    // q_1_2：西邻 q_1_1 → 取邻块 east 边。
    expect(byId.get("q_1_2")!.neighbors).toEqual([
      { id: "q_1_1", dir: "west", neighborEdgeSide: "east" },
    ]);
    // q_2_1：北邻 q_1_1 → 取邻块 south 边。
    expect(byId.get("q_2_1")!.neighbors).toEqual([
      { id: "q_1_1", dir: "north", neighborEdgeSide: "south" },
    ]);
    for (const id of ["q_0_1", "q_1_0", "q_1_2", "q_2_1"]) {
      expect(byId.get(id)!.neighbors).toHaveLength(1);
    }
  });

  it("每个角块恰 2 个已生成正交邻，dir/对边一致", () => {
    const byId = new Map(order.map((o) => [o.id, o]));
    // q_0_0：东邻 q_0_1 + 南邻 q_1_0（固定检查顺序 west,north,east,south → east 先于 south）。
    expect(byId.get("q_0_0")!.neighbors).toEqual([
      { id: "q_0_1", dir: "east", neighborEdgeSide: "west" },
      { id: "q_1_0", dir: "south", neighborEdgeSide: "north" },
    ]);
    // q_0_2：西邻 q_0_1 + 南邻 q_1_2。
    expect(byId.get("q_0_2")!.neighbors).toEqual([
      { id: "q_0_1", dir: "west", neighborEdgeSide: "east" },
      { id: "q_1_2", dir: "south", neighborEdgeSide: "north" },
    ]);
    // q_2_0：北邻 q_1_0 + 东邻 q_2_1（固定检查顺序 west,north,east,south → north 先于 east）。
    expect(byId.get("q_2_0")!.neighbors).toEqual([
      { id: "q_1_0", dir: "north", neighborEdgeSide: "south" },
      { id: "q_2_1", dir: "east", neighborEdgeSide: "west" },
    ]);
    // q_2_2：北邻 q_1_2 + 西邻 q_2_1（固定检查顺序 → west 先于 north）。
    expect(byId.get("q_2_2")!.neighbors).toEqual([
      { id: "q_2_1", dir: "west", neighborEdgeSide: "east" },
      { id: "q_1_2", dir: "north", neighborEdgeSide: "south" },
    ]);
    for (const id of ["q_0_0", "q_0_2", "q_2_0", "q_2_2"]) {
      expect(byId.get(id)!.neighbors).toHaveLength(2);
    }
  });
});

describe("gridSeamGenerationOrder(2)：邻接关系集合与 legacy seamGenerationOrder() 一致", () => {
  it("两者产出相同的 {目标块→邻块@对边} 关系集合（顺序无关）", () => {
    // 把每条已生成邻关系编码为有向关系串，比较为集合（不耦合各自的访问顺序）。
    const relSet = (
      blocks: Array<{ id: string; neighbors: Array<{ id: string; neighborEdgeSide: string }> }>,
    ) =>
      new Set(
        blocks.flatMap((b) =>
          b.neighbors.map((nb) => `${b.id}<-${nb.id}@${nb.neighborEdgeSide}`),
        ),
      );

    const legacy = relSet(seamGenerationOrder() as never);
    const grid = relSet(gridSeamGenerationOrder(2) as never);

    // 同样数量（2×2 共 4 条已生成邻关系：q_0_1<-q_0_0, q_1_0<-q_0_0, q_1_1<-q_1_0, q_1_1<-q_0_1）。
    expect(grid.size).toBe(legacy.size);
    expect(grid).toEqual(legacy);
  });

  it("仅 4 块且 id 集合一致", () => {
    const grid = gridSeamGenerationOrder(2);
    expect(grid.map((g) => g.id).sort()).toEqual([
      tileId(0, 0),
      tileId(0, 1),
      tileId(1, 0),
      tileId(1, 1),
    ]);
  });
});

describe("overlapBand：四向 band/srcRect/dstRect", () => {
  const target = { width: 100, height: 100 };
  const neighbor = { width: 100, height: 100 };

  it("frac=0.15 → band=15，四向 srcRect/dstRect 与契约逐字段一致", () => {
    const W = 100;
    const H = 100;
    const band = 15;

    const west = overlapBand(target, neighbor, "west", { overlapFraction: 0.15 });
    expect(west.bandPx).toBe(band);
    expect(west.srcRect).toEqual({ left: 100 - band, top: 0, width: band, height: H });
    expect(west.dstRect).toEqual({ left: 0, top: 0, width: band, height: H });
    expect(west.neighborEdgeSide).toBe("east");

    const east = overlapBand(target, neighbor, "east", { overlapFraction: 0.15 });
    expect(east.bandPx).toBe(band);
    expect(east.srcRect).toEqual({ left: 0, top: 0, width: band, height: H });
    expect(east.dstRect).toEqual({ left: W - band, top: 0, width: band, height: H });

    const north = overlapBand(target, neighbor, "north", { overlapFraction: 0.15 });
    expect(north.bandPx).toBe(band);
    expect(north.srcRect).toEqual({ left: 0, top: 100 - band, width: W, height: band });
    expect(north.dstRect).toEqual({ left: 0, top: 0, width: W, height: band });

    const south = overlapBand(target, neighbor, "south", { overlapFraction: 0.15 });
    expect(south.bandPx).toBe(band);
    expect(south.srcRect).toEqual({ left: 0, top: 0, width: W, height: band });
    expect(south.dstRect).toEqual({ left: 0, top: H - band, width: W, height: band });
  });
});

describe("resolveOverlapFraction：显式 / env / 默认 + 夹取", () => {
  const ORIG = process.env.WX_SEAM_OVERLAP;
  beforeEach(() => {
    delete process.env.WX_SEAM_OVERLAP;
  });
  afterEach(() => {
    if (ORIG === undefined) delete process.env.WX_SEAM_OVERLAP;
    else process.env.WX_SEAM_OVERLAP = ORIG;
  });

  it("0.05→0.10，0.30→0.25，undefined→0.15", () => {
    expect(resolveOverlapFraction(0.05)).toBe(0.1);
    expect(resolveOverlapFraction(0.3)).toBe(0.25);
    expect(resolveOverlapFraction(undefined)).toBe(0.15);
  });

  it("env WX_SEAM_OVERLAP=0.2（无显式 opt）→ 0.2", () => {
    process.env.WX_SEAM_OVERLAP = "0.2";
    expect(resolveOverlapFraction(undefined)).toBe(0.2);
    // 显式 opt 优先于 env。
    expect(resolveOverlapFraction(0.12)).toBe(0.12);
  });
});

// ── fake sharp（镜像 test/seam-conditioning.test.ts 的可链式替身；记录 create + composite）──
type CompositeEntry = { input: Buffer; raw?: { width: number; height: number; channels: number }; left: number; top: number };
type FakeRec = {
  createArgs: any[];
  composites: CompositeEntry[][];
  extracts: any[];
};

function makeFakeSharp(rec: FakeRec) {
  // 工厂：两种调用形态 —— sharp({create:...}) 透明底 / sharp(buf) 源图 / sharp(rawData,{raw}) 重编码。
  const fakeSharp = (arg: any, opts?: any) => {
    if (arg && typeof arg === "object" && arg.create) {
      rec.createArgs.push(arg.create);
    }
    const api: any = {
      ensureAlpha() {
        return api;
      },
      extract(region: any) {
        rec.extracts.push(region);
        // 记下当前 extract 区域，供 toBuffer 时回填 width/height。
        api.__extract = region;
        return api;
      },
      raw() {
        api.__raw = true;
        return api;
      },
      png() {
        return api;
      },
      composite(list: CompositeEntry[]) {
        rec.composites.push(list);
        return api;
      },
      async toBuffer(o?: { resolveWithObject?: boolean }) {
        if (o && o.resolveWithObject) {
          // 抽条 raw：返回与 extract 区域同尺寸的假数据。
          const region = api.__extract || { width: 1, height: 1 };
          const width = region.width;
          const height = region.height;
          const channels = 4;
          return {
            data: Buffer.alloc(width * height * channels, 1),
            info: { width, height, channels },
          };
        }
        return Buffer.from("png-bytes");
      },
    };
    return api;
  };
  return fakeSharp;
}

describe("buildOverlapTemplate：合成条目 left/top + raw.channels + 角块双带 + 透明底", () => {
  it("单邻（east）：1 个 composite 条目落到 dstRect 左上、raw.channels===4", async () => {
    const rec: FakeRec = { createArgs: [], composites: [], extracts: [] };
    const sharp = makeFakeSharp(rec);
    const target = { width: 100, height: 100 };
    const out = await buildOverlapTemplate({
      targetRect: target,
      neighbors: [
        { dir: "east", neighborEdgeSide: "west", image: Buffer.from("E"), rect: { width: 100, height: 100 } },
      ],
      overlapFraction: 0.15,
      deps: { sharp },
    });

    expect(rec.composites).toHaveLength(1);
    const entries = rec.composites[0];
    expect(entries).toHaveLength(1);
    const e = entries[0];
    expect(e.raw!.channels).toBe(4);
    expect(e.raw!.width).toBe(15);
    expect(e.raw!.height).toBe(100);
    // east → dstRect.left = W-band = 85, top = 0
    expect(e.left).toBe(85);
    expect(e.top).toBe(0);

    // 透明底：channels:4 + background.alpha:0
    expect(rec.createArgs).toHaveLength(1);
    expect(rec.createArgs[0].channels).toBe(4);
    expect(rec.createArgs[0].background.alpha).toBe(0);

    expect(Buffer.isBuffer(out.templateBuf)).toBe(true);
    expect(Buffer.isBuffer(out.maskBuf)).toBe(true);
    expect(out.bands).toHaveLength(1);
  });

  it("角块（两邻：west 竖带 + north 横带）→ 恰 2 个 composite 条目，一竖一横", async () => {
    const rec: FakeRec = { createArgs: [], composites: [], extracts: [] };
    const sharp = makeFakeSharp(rec);
    const target = { width: 100, height: 100 };
    const out = await buildOverlapTemplate({
      targetRect: target,
      neighbors: [
        { dir: "west", neighborEdgeSide: "east", image: Buffer.from("W"), rect: { width: 100, height: 100 } },
        { dir: "north", neighborEdgeSide: "south", image: Buffer.from("N"), rect: { width: 100, height: 100 } },
      ],
      overlapFraction: 0.15,
      deps: { sharp },
    });

    const entries = rec.composites[0];
    expect(entries).toHaveLength(2);

    // west → 竖带：width=band(15), height=H(100), dst left=0 top=0
    const vertical = entries.find((e) => e.raw!.width === 15 && e.raw!.height === 100)!;
    expect(vertical).toBeTruthy();
    expect(vertical.left).toBe(0);
    expect(vertical.top).toBe(0);

    // north → 横带：width=W(100), height=band(15), dst left=0 top=0
    const horizontal = entries.find((e) => e.raw!.width === 100 && e.raw!.height === 15)!;
    expect(horizontal).toBeTruthy();
    expect(horizontal.left).toBe(0);
    expect(horizontal.top).toBe(0);

    expect(out.bands).toHaveLength(2);
    // 透明底 channels:4 + alpha:0
    expect(rec.createArgs[0].channels).toBe(4);
    expect(rec.createArgs[0].background.alpha).toBe(0);
  });
});
