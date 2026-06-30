import { describe, it, expect } from "vitest";
import {
  restoreProtectedRaw,
  featherBandMask,
  binarizeMask,
} from "../generators/map/src/seam-core.mjs";

// WX-MAP-REQ-009（扩展）/ WX-GEN-TEST-009 — 接缝复原（逐字节）+ 带掩码羽化（保护结构）。
// 全部用手搓的小 raw RGBA（4×4, channels 4），不依赖 sharp。

const W = 4;
const H = 4;
const CH = 4;
const PIX = W * H;

/** 用单一 RGBA 填满整张图。 */
function solid(r: number, g: number, b: number, a: number): { data: Buffer; width: number; height: number } {
  const data = Buffer.alloc(PIX * CH);
  for (let p = 0; p < PIX; p += 1) {
    data[p * CH] = r;
    data[p * CH + 1] = g;
    data[p * CH + 2] = b;
    data[p * CH + 3] = a;
  }
  return { data, width: W, height: H };
}

/** 构造 alpha 掩码：alphaAt(x,y) 决定第 4 通道（RGB 任意）。 */
function maskFrom(alphaAt: (x: number, y: number) => number): { data: Buffer; width: number; height: number } {
  const data = Buffer.alloc(PIX * CH);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const p = y * W + x;
      data[p * CH + 3] = alphaAt(x, y);
    }
  }
  return { data, width: W, height: H };
}

describe("restoreProtectedRaw：受保护像素逐字节 == overlap；其余 == generated", () => {
  it("左半列受保护（alpha 255）→ 字节同 overlap；右半保留 generated", () => {
    const generated = solid(10, 20, 30, 255);
    const overlap = solid(200, 210, 220, 200);
    // 左两列保护（x<2），右两列不保护。
    const mask = maskFrom((x) => (x < 2 ? 255 : 0));

    const { data: out, changed } = restoreProtectedRaw(generated, overlap, mask, {
      threshold: 8,
      channels: CH,
    });
    expect(changed).toBe(H * 2); // 每行 2 像素，共 4 行

    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const p = (y * W + x) * CH;
        const want = x < 2 ? overlap : generated;
        // 逐字节比对该像素 4 通道。
        expect(
          Buffer.compare(
            out.subarray(p, p + CH),
            want.data.subarray(p, p + CH),
          ),
          `pixel(${x},${y})`,
        ).toBe(0);
      }
    }
  });

  it("阈值语义：mask alpha===threshold 不复制；threshold+1 复制", () => {
    const generated = solid(1, 2, 3, 255);
    const overlap = solid(9, 8, 7, 255);
    const threshold = 8;
    // x=0 → alpha=threshold（不复制）；x=1 → alpha=threshold+1（复制）；其余 0。
    const mask = maskFrom((x) => (x === 0 ? threshold : x === 1 ? threshold + 1 : 0));
    const { out, changed } = (() => {
      const r = restoreProtectedRaw(generated, overlap, mask, { threshold, channels: CH });
      return { out: r.data, changed: r.changed };
    })();
    expect(changed).toBe(H); // 仅 x=1 那一列，共 4 像素
    for (let y = 0; y < H; y += 1) {
      const p0 = (y * W + 0) * CH;
      const p1 = (y * W + 1) * CH;
      expect(Buffer.compare(out.subarray(p0, p0 + CH), generated.data.subarray(p0, p0 + CH))).toBe(0);
      expect(Buffer.compare(out.subarray(p1, p1 + CH), overlap.data.subarray(p1, p1 + CH))).toBe(0);
    }
  });

  it("输出长度 == generated 长度（维度不变）；入参不被修改", () => {
    const generated = solid(10, 20, 30, 255);
    const overlap = solid(200, 210, 220, 200);
    const mask = maskFrom(() => 255);
    const genCopy = Buffer.from(generated.data);
    const ovCopy = Buffer.from(overlap.data);
    const maskCopy = Buffer.from(mask.data);

    const { data: out } = restoreProtectedRaw(generated, overlap, mask, { threshold: 8, channels: CH });
    expect(out.length).toBe(generated.data.length);
    // 入参未被 mutate。
    expect(Buffer.compare(generated.data, genCopy)).toBe(0);
    expect(Buffer.compare(overlap.data, ovCopy)).toBe(0);
    expect(Buffer.compare(mask.data, maskCopy)).toBe(0);
  });

  it("alpha 不被破坏：overlap alpha 200 / generated 255 → 受保护端 alpha 200、未保护 255（4 通道整像素 verbatim）", () => {
    const generated = solid(10, 20, 30, 255);
    const overlap = solid(111, 122, 133, 200);
    const mask = maskFrom((x) => (x < 2 ? 255 : 0));
    const { data: out } = restoreProtectedRaw(generated, overlap, mask, { threshold: 8, channels: CH });
    for (let y = 0; y < H; y += 1) {
      // 受保护像素 (x=0)：alpha 200 且 RGB == overlap。
      const pp = (y * W + 0) * CH;
      expect(out[pp]).toBe(111);
      expect(out[pp + 1]).toBe(122);
      expect(out[pp + 2]).toBe(133);
      expect(out[pp + 3]).toBe(200);
      // 未保护像素 (x=3)：alpha 255 且 RGB == generated。
      const pu = (y * W + 3) * CH;
      expect(out[pu]).toBe(10);
      expect(out[pu + 3]).toBe(255);
    }
  });

  it("决定论：同输入两次运行字节一致", () => {
    const generated = solid(5, 6, 7, 255);
    const overlap = solid(50, 60, 70, 128);
    const mask = maskFrom((x, y) => ((x + y) % 2 === 0 ? 255 : 0));
    const a = restoreProtectedRaw(generated, overlap, mask, { threshold: 8, channels: CH }).data;
    const b = restoreProtectedRaw(generated, overlap, mask, { threshold: 8, channels: CH }).data;
    expect(Buffer.compare(a, b)).toBe(0);
  });
});

describe("binarizeMask：alpha 平面 → 0|255", () => {
  it(">threshold 置 255，否则 0", () => {
    const alpha = Uint8Array.from([0, 8, 9, 255, 7]);
    const out = binarizeMask(alpha, { threshold: 8 });
    expect(Array.from(out)).toEqual([0, 0, 255, 255, 0]);
  });
});

describe("featherBandMask：保护结构、腐蚀非结构边缘、严格 0|255", () => {
  it("protectMask 标记的路心列 feather 后仍 255；非结构边缘 255 被腐蚀为 0", () => {
    // 6×4 全 255 的带；路心 = 第 2 列（x===2）全列标记 1。
    const w = 6;
    const h = 4;
    const binary = new Uint8Array(w * h).fill(255);
    const protect = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) protect[y * w + 2] = 1;

    const out = featherBandMask(binary, w, h, { featherPx: 1, protectMask: protect });

    // 路心列（x=2）应全部保留 255。
    for (let y = 0; y < h; y += 1) {
      expect(out[y * w + 2], `road-center(2,${y})`).toBe(255);
    }
    // 非结构的左右/上下最外圈应被腐蚀为 0（越界视作 0 → 边缘像素有 0 邻）。
    for (let y = 0; y < h; y += 1) {
      expect(out[y * w + 0], `left-rim(0,${y})`).toBe(0); // 最左列
      expect(out[y * w + 5], `right-rim(5,${y})`).toBe(0); // 最右列
    }
    // 输出严格 0|255。
    for (const v of out) expect(v === 0 || v === 255).toBe(true);
    // 不改入参。
    for (const v of binary) expect(v).toBe(255);
  });

  it("羽化后的掩码用于 restoreProtectedRaw：路心像素仍逐字节保护", () => {
    // 把上面的 feather 输出当 alpha 掩码（255→保护），核对路心列被换成 overlap。
    const w = 6;
    const h = 4;
    const binary = new Uint8Array(w * h).fill(255);
    const protect = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) protect[y * w + 2] = 1;
    const feathered = featherBandMask(binary, w, h, { featherPx: 1, protectMask: protect });

    // 构造 6×4 RGBA 三图；mask 的 alpha 取 feathered。
    const pix = w * h;
    const generated = Buffer.alloc(pix * CH);
    const overlap = Buffer.alloc(pix * CH);
    const maskBuf = Buffer.alloc(pix * CH);
    for (let p = 0; p < pix; p += 1) {
      generated[p * CH] = 10;
      generated[p * CH + 3] = 255;
      overlap[p * CH] = 200;
      overlap[p * CH + 3] = 255;
      maskBuf[p * CH + 3] = feathered[p];
    }
    const { data: out } = restoreProtectedRaw(
      { data: generated, width: w, height: h },
      { data: overlap, width: w, height: h },
      { data: maskBuf, width: w, height: h },
      { threshold: 8, channels: CH },
    );
    // 路心列（feather 后仍 255）→ 受保护 → R==200。
    for (let y = 0; y < h; y += 1) {
      const p = (y * w + 2) * CH;
      expect(out[p], `road-center protected(2,${y})`).toBe(200);
    }
    // 最左列（feather 后为 0）→ 不保护 → 保留 generated R==10。
    for (let y = 0; y < h; y += 1) {
      const p = (y * w + 0) * CH;
      expect(out[p], `eroded rim keeps generated(0,${y})`).toBe(10);
    }
  });

  it("决定论：相同输入两次 feather 完全一致", () => {
    const w = 5;
    const h = 5;
    const binary = new Uint8Array(w * h).fill(255);
    const a = featherBandMask(binary, w, h, { featherPx: 2 });
    const b = featherBandMask(binary, w, h, { featherPx: 2 });
    expect(Buffer.compare(Buffer.from(a), Buffer.from(b))).toBe(0);
  });
});
