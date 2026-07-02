import { describe, it, expect } from "vitest";
// 纯代码（无视觉模型）像素级出图质量评分（WX-GEN-REQ-015）。
// 见 generators/map/src/visual-quality-review.mjs：分层为「纯数学(FromRaw)」+「sharp 解码层」+「聚合层」。
// 根 vitest 无原生 sharp 二进制 —— 全部经 fake sharp 依赖注入（镜像 test/overlap-template.test.ts 的模式）。
import {
  computeGroundNoiseFromRaw,
  computeGroundNoiseScore,
  computeRunLengthHistogramFromRaw,
  computeRunLengthSimilarityFromRaw,
  computeDominantRunLength,
  computeRoadDominanceFromRaw,
  computeRoadVisualDominance,
  computeSeamContinuityFromRaw,
  computeSeamContinuity,
  reviewVisualQuality,
} from "../generators/map/src/visual-quality-review.mjs";

// ── 手搓 raw RGBA 像素构造工具 ──

const CH = 4;

/** 构造 width×height 的 raw RGBA，由 colorAt(x,y)->[r,g,b,a] 决定每个像素。 */
function buildRaw(width: number, height: number, colorAt: (x: number, y: number) => [number, number, number, number]) {
  const data = Buffer.alloc(width * height * CH);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * CH;
      const [r, g, b, a] = colorAt(x, y);
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = a;
    }
  }
  return { data, width, height, channels: CH };
}

/** 4 象限纯色块（每象限 >=8x8），模拟真像素画的大片同色游程，无孤立噪点。 */
function buildCleanBlocky(size = 32) {
  const half = size / 2;
  const colors: [number, number, number, number][] = [
    [40, 160, 40, 255], // 左上：草绿
    [120, 90, 40, 255], // 右上：泥棕
    [40, 60, 200, 255], // 左下：水蓝
    [200, 200, 200, 255], // 右下：石灰
  ];
  return buildRaw(size, size, (x, y) => {
    const qx = x < half ? 0 : 1;
    const qy = y < half ? 0 : 1;
    return colors[qy * 2 + qx];
  });
}

/**
 * 逐像素 TV 雪花噪点：每个像素独立取一个几乎随机的 RGB（确定性哈希，而非 Math.random——
 * 保证测试可复现），模拟"整张图逐像素独立抖动"的假纹理故障模式。
 * 用确定性整数哈希（无 Math.random/Date.now）生成，同输入恒定同输出。
 */
function buildPixelNoise(size = 32) {
  return buildRaw(size, size, (x, y) => {
    // 简单确定性整数哈希混合 x/y/x*y，产出接近均匀分布的 24-bit 颜色。
    const h = (((x * 2654435761) ^ (y * 40503) ^ ((x + y) * 97) ^ (x * y * 97)) >>> 0);
    const r = h % 256;
    const g = (h >>> 8) % 256;
    const b = (h >>> 16) % 256;
    return [r, g, b, 255];
  });
}

// ── (a) computeGroundNoiseFromRaw ──

describe("computeGroundNoiseFromRaw：干净色块 low vs 逐像素噪点 high", () => {
  it("4 象限纯色块（每象限>=8x8）→ groundNoiseScore 接近 0（<0.1）", () => {
    const raw = buildCleanBlocky(32);
    const { groundNoiseScore, sampledCount } = computeGroundNoiseFromRaw(raw, { stride: 3 });
    expect(sampledCount).toBeGreaterThan(0);
    expect(groundNoiseScore).toBeLessThan(0.1);
  });

  it("逐像素强对比噪点 → groundNoiseScore 明显更高（>0.5 且严格大于干净图）", () => {
    const clean = buildCleanBlocky(32);
    const noisy = buildPixelNoise(32);
    const cleanResult = computeGroundNoiseFromRaw(clean, { stride: 1 });
    const noisyResult = computeGroundNoiseFromRaw(noisy, { stride: 1 });
    expect(noisyResult.groundNoiseScore).toBeGreaterThan(0.5);
    expect(noisyResult.groundNoiseScore).toBeGreaterThan(cleanResult.groundNoiseScore);
  });

  it("阈值参数可调：极端 outlierThreshold（不可能达到）→ 噪点计数归零", () => {
    const noisy = buildPixelNoise(32);
    const { groundNoiseScore } = computeGroundNoiseFromRaw(noisy, { stride: 1, outlierThreshold: 10000 });
    expect(groundNoiseScore).toBe(0);
  });
});

// ── (b) computeRunLengthHistogramFromRaw / computeRunLengthSimilarityFromRaw ──

describe("computeRunLengthHistogramFromRaw：8x8 色块棋盘 -> 众数≈8；噪点 -> 众数很短", () => {
  it("8x8 色块棋盘（32x32，2 种颜色交替每 8px）→ dominantRunLength 在合理范围（>=6）", () => {
    const size = 32;
    const raw = buildRaw(size, size, (x) => {
      const block = Math.floor(x / 8) % 2;
      return block === 0 ? [30, 30, 30, 255] : [220, 220, 220, 255];
    });
    const { dominantRunLength } = computeRunLengthHistogramFromRaw(raw, { stride: 1, rowStride: 4 });
    expect(dominantRunLength).toBeGreaterThanOrEqual(6);
  });

  it("逐像素噪点 → dominantRunLength 很短（<=2）", () => {
    const noisy = buildPixelNoise(32);
    const { dominantRunLength } = computeRunLengthHistogramFromRaw(noisy, { stride: 1, rowStride: 4 });
    expect(dominantRunLength).toBeLessThanOrEqual(2);
  });

  it("computeRunLengthSimilarityFromRaw：同一张图与自身比较 → pixelScaleConsistency = 1", () => {
    const raw = buildCleanBlocky(32);
    const { pixelScaleConsistency, dominantRunLengthA, dominantRunLengthB } = computeRunLengthSimilarityFromRaw(
      raw,
      raw,
      { stride: 1, rowStride: 4 },
    );
    expect(dominantRunLengthA).toBe(dominantRunLengthB);
    expect(pixelScaleConsistency).toBe(1);
  });

  it("computeRunLengthSimilarityFromRaw：色块图 vs 噪点图 → 相似度明显 < 1", () => {
    const blocky = (() => {
      const size = 32;
      return buildRaw(size, size, (x) => {
        const block = Math.floor(x / 8) % 2;
        return block === 0 ? [30, 30, 30, 255] : [220, 220, 220, 255];
      });
    })();
    const noisy = buildPixelNoise(32);
    const { pixelScaleConsistency } = computeRunLengthSimilarityFromRaw(blocky, noisy, { stride: 1, rowStride: 4 });
    expect(pixelScaleConsistency).toBeLessThan(0.6);
  });
});

// ── (c) computeRoadDominanceFromRaw ──

describe("computeRoadDominanceFromRaw：30%/70% 双色图 + hint=30%色 -> ≈0.3", () => {
  it("30 行(共100行等价比例)为道路色、其余为另一色 -> roadVisualDominance≈0.3（容差0.05）", () => {
    const width = 10;
    const height = 100;
    const roadColor: [number, number, number] = [230, 200, 40];
    const otherColor: [number, number, number] = [20, 60, 20];
    const raw = buildRaw(width, height, (_x, y) => {
      const isRoad = y < 30; // 前 30% 行是道路色 -> 30%
      const [r, g, b] = isRoad ? roadColor : otherColor;
      return [r, g, b, 255];
    });
    const { roadVisualDominance } = computeRoadDominanceFromRaw(raw, {
      r: roadColor[0],
      g: roadColor[1],
      b: roadColor[2],
    }, { stride: 1 });
    expect(roadVisualDominance).toBeGreaterThan(0.25);
    expect(roadVisualDominance).toBeLessThan(0.35);
  });
});

// ── (d) computeSeamContinuityFromRaw ──

describe("computeSeamContinuityFromRaw：相同条 -> ≈1；黑白对撞条 -> 接近 0", () => {
  it("两条完全相同的窄条 -> seamContinuity = 1, avgDistance = 0", () => {
    const strip = buildRaw(4, 16, () => [100, 150, 200, 255]);
    const stripCopy = buildRaw(4, 16, () => [100, 150, 200, 255]);
    const { seamContinuity, avgDistance } = computeSeamContinuityFromRaw(strip, stripCopy);
    expect(avgDistance).toBe(0);
    expect(seamContinuity).toBe(1);
  });

  it("一条全黑、一条全白 -> seamContinuity 接近 0", () => {
    const black = buildRaw(4, 16, () => [0, 0, 0, 255]);
    const white = buildRaw(4, 16, () => [255, 255, 255, 255]);
    const { seamContinuity, avgDistance } = computeSeamContinuityFromRaw(black, white);
    // 黑白 RGB 欧氏距离 = sqrt(255^2*3) ≈ 441.7，远超默认 maxDistanceForZeroScore(200) -> clamp 到 0。
    expect(avgDistance).toBeGreaterThan(400);
    expect(seamContinuity).toBe(0);
  });

  it("尺寸不匹配 -> 抛错", () => {
    const a = buildRaw(4, 16, () => [1, 2, 3, 255]);
    const b = buildRaw(5, 16, () => [1, 2, 3, 255]);
    expect(() => computeSeamContinuityFromRaw(a, b)).toThrow();
  });
});

// ── fake sharp（供 sharp 解码层 + 聚合层测试；镜像 overlap-template.test.ts 的可链式替身）──
// 本 fake sharp 把"输入"直接当作已经是一个 raw 像素描述对象包装出的 Buffer 使用：
// 我们在测试里把 `{data,width,height,channels}` 通过 wrapRaw() 序列化为一个自定义 Buffer，
// fake sharp 的 raw().toBuffer() 再把它解包还原 —— 这样可以在无真实 sharp 二进制的环境下，
// 用手搓像素数组驱动"整条 Buffer -> compute* -> 结果"的端到端路径。

type RawImg = { data: Buffer; width: number; height: number; channels: number };

const MAGIC = Buffer.from("WXVQR1"); // 自定义"伪 PNG"头，避免与真实二进制混淆。

function wrapRaw(raw: RawImg): Buffer {
  const header = Buffer.alloc(12);
  header.writeUInt32LE(raw.width, 0);
  header.writeUInt32LE(raw.height, 4);
  header.writeUInt32LE(raw.channels, 8);
  return Buffer.concat([MAGIC, header, raw.data]);
}

function unwrapRaw(buf: Buffer): RawImg {
  if (Buffer.compare(buf.subarray(0, MAGIC.length), MAGIC) !== 0) {
    throw new Error("unwrapRaw: 不是 wrapRaw() 产生的测试用 Buffer");
  }
  const header = buf.subarray(MAGIC.length, MAGIC.length + 12);
  const width = header.readUInt32LE(0);
  const height = header.readUInt32LE(4);
  const channels = header.readUInt32LE(8);
  const data = buf.subarray(MAGIC.length + 12);
  return { data: Buffer.from(data), width, height, channels };
}

function makeFakeSharp() {
  return (input: Buffer) => {
    const raw = unwrapRaw(input);
    const api: any = {
      ensureAlpha() {
        return api;
      },
      raw() {
        return api;
      },
      async toBuffer(o?: { resolveWithObject?: boolean }) {
        if (o && o.resolveWithObject) {
          return {
            data: raw.data,
            info: { width: raw.width, height: raw.height, channels: raw.channels },
          };
        }
        return raw.data;
      },
    };
    return api;
  };
}

const fakeSharpDeps = { sharp: makeFakeSharp() };

// ── sharp 解码层：确认 Buffer 入口正确委托给 FromRaw 数学层 ──

describe("computeGroundNoiseScore（sharp 解码层，注入 fake sharp）", () => {
  it("干净色块 buffer -> 与 FromRaw 直接计算结果一致", async () => {
    const raw = buildCleanBlocky(32);
    const buf = wrapRaw(raw);
    const viaBuffer = await computeGroundNoiseScore(buf, { deps: fakeSharpDeps, stride: 3 });
    const viaRaw = computeGroundNoiseFromRaw(raw, { stride: 3 });
    expect(viaBuffer.groundNoiseScore).toBe(viaRaw.groundNoiseScore);
  });
});

describe("computeDominantRunLength（sharp 解码层）：无参考 vs 有参考两种返回形状", () => {
  it("无 referenceBuffer -> hasReference:false + dominantRunLength 数值", async () => {
    const raw = buildCleanBlocky(32);
    const buf = wrapRaw(raw);
    const result = await computeDominantRunLength(buf, { deps: fakeSharpDeps, stride: 1, rowStride: 4 });
    expect(result.hasReference).toBe(false);
    expect(typeof result.dominantRunLength).toBe("number");
  });

  it("提供 referenceBuffer -> hasReference:true + pixelScaleConsistency", async () => {
    const raw = buildCleanBlocky(32);
    const buf = wrapRaw(raw);
    const refBuf = wrapRaw(raw);
    const result = await computeDominantRunLength(buf, {
      deps: fakeSharpDeps,
      referenceBuffer: refBuf,
      stride: 1,
      rowStride: 4,
    });
    expect(result.hasReference).toBe(true);
    expect(result.pixelScaleConsistency).toBe(1);
  });
});

describe("computeRoadVisualDominance（sharp 解码层）", () => {
  it("缺少 roadColorHint -> 抛错", async () => {
    const raw = buildCleanBlocky(8);
    const buf = wrapRaw(raw);
    await expect(computeRoadVisualDominance(buf, { deps: fakeSharpDeps })).rejects.toThrow();
  });

  it("30%/70% 双色图通过 Buffer 入口 -> 与 FromRaw 一致", async () => {
    const width = 10;
    const height = 100;
    const roadColor: [number, number, number] = [230, 200, 40];
    const raw = buildRaw(width, height, (_x, y) =>
      y < 30 ? [...roadColor, 255] : [20, 60, 20, 255],
    );
    const buf = wrapRaw(raw);
    const result = await computeRoadVisualDominance(buf, {
      deps: fakeSharpDeps,
      roadColorHint: { r: roadColor[0], g: roadColor[1], b: roadColor[2] },
      stride: 1,
    });
    expect(result.roadVisualDominance).toBeGreaterThan(0.25);
    expect(result.roadVisualDominance).toBeLessThan(0.35);
  });
});

describe("computeSeamContinuity（sharp 解码层）", () => {
  it("两条相同窄条的 Buffer -> seamContinuity = 1", async () => {
    const strip = buildRaw(4, 16, () => [100, 150, 200, 255]);
    const bufA = wrapRaw(strip);
    const bufB = wrapRaw(strip);
    const result = await computeSeamContinuity(bufA, bufB, { deps: fakeSharpDeps });
    expect(result.seamContinuity).toBe(1);
  });
});

// ── (e) reviewVisualQuality 聚合器 ──

describe("reviewVisualQuality：聚合 pass/issues", () => {
  it("干净色块图 -> pass=true，groundNoiseScore 低，issues 不含噪点相关消息", async () => {
    const raw = buildCleanBlocky(32);
    const buf = wrapRaw(raw);
    const result = await reviewVisualQuality(buf, { deps: fakeSharpDeps, stride: 3 });
    expect(result.pass).toBe(true);
    expect(result.groundNoiseScore).toBeLessThan(0.15);
    expect(result.issues.some((m) => m.includes("噪点"))).toBe(false);
  });

  it("逐像素噪点图 -> pass=false，issues 含中文噪点消息", async () => {
    const raw = buildPixelNoise(32);
    const buf = wrapRaw(raw);
    const result = await reviewVisualQuality(buf, { deps: fakeSharpDeps, stride: 1 });
    expect(result.pass).toBe(false);
    expect(result.issues.some((m) => m.includes("噪点") && m.includes("groundNoiseScore"))).toBe(true);
  });

  it("提供 referenceBuffer/roadColorHint/edge strips -> 对应字段非 null 且按阈值判定", async () => {
    const raw = buildCleanBlocky(32);
    const buf = wrapRaw(raw);
    const refBuf = wrapRaw(raw);
    const roadColor = { r: 40, g: 160, b: 40 }; // 与左上象限颜色一致
    const strip = buildRaw(4, 16, () => [10, 10, 10, 255]);
    const ownStrip = wrapRaw(strip);
    const neighborStrip = wrapRaw(strip);

    const result = await reviewVisualQuality(buf, {
      deps: fakeSharpDeps,
      stride: 3,
      rowStride: 4,
      referenceBuffer: refBuf,
      roadColorHint: roadColor,
      ownEdgeStrip: ownStrip,
      neighborEdgeStrip: neighborStrip,
    });

    expect(result.pixelScaleConsistency).not.toBeNull();
    expect(result.roadVisualDominance).not.toBeNull();
    expect(result.seamContinuity).toBe(1);
  });

  it("不提供可选输入 -> 对应字段为 null（未计算）", async () => {
    const raw = buildCleanBlocky(16);
    const buf = wrapRaw(raw);
    const result = await reviewVisualQuality(buf, { deps: fakeSharpDeps, stride: 3 });
    expect(result.pixelScaleConsistency).toBeNull();
    expect(result.roadVisualDominance).toBeNull();
    expect(result.seamContinuity).toBeNull();
  });
});

// ── (f) 决定论 ──

describe("决定论：同输入两次调用 -> 完全一致", () => {
  it("computeGroundNoiseFromRaw 两次一致", () => {
    const raw = buildPixelNoise(24);
    const a = computeGroundNoiseFromRaw(raw, { stride: 2 });
    const b = computeGroundNoiseFromRaw(raw, { stride: 2 });
    expect(a).toEqual(b);
  });

  it("computeRunLengthHistogramFromRaw 两次一致", () => {
    const raw = buildCleanBlocky(24);
    const a = computeRunLengthHistogramFromRaw(raw, { stride: 1, rowStride: 3 });
    const b = computeRunLengthHistogramFromRaw(raw, { stride: 1, rowStride: 3 });
    expect(a).toEqual(b);
  });

  it("computeRoadDominanceFromRaw 两次一致", () => {
    const raw = buildCleanBlocky(24);
    const hint = { r: 40, g: 160, b: 40 };
    const a = computeRoadDominanceFromRaw(raw, hint, { stride: 2 });
    const b = computeRoadDominanceFromRaw(raw, hint, { stride: 2 });
    expect(a).toEqual(b);
  });

  it("computeSeamContinuityFromRaw 两次一致", () => {
    const a1 = buildRaw(4, 8, () => [50, 60, 70, 255]);
    const b1 = buildRaw(4, 8, () => [55, 62, 80, 255]);
    const r1 = computeSeamContinuityFromRaw(a1, b1);
    const r2 = computeSeamContinuityFromRaw(a1, b1);
    expect(r1).toEqual(r2);
  });

  it("reviewVisualQuality 两次调用（同 buffer）-> 结果完全一致", async () => {
    const raw = buildPixelNoise(24);
    const buf = wrapRaw(raw);
    const r1 = await reviewVisualQuality(buf, { deps: fakeSharpDeps, stride: 2 });
    const r2 = await reviewVisualQuality(buf, { deps: fakeSharpDeps, stride: 2 });
    expect(r1).toEqual(r2);
  });
});
