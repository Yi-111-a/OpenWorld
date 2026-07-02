import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { describe, it, expect } from "vitest";
import {
  extractDominantPalette,
  snapToPalette,
  paletteDistance,
} from "../generators/map/src/palette-quantizer.mjs";

// WX-MAP-REQ-010 / WX-GEN-TEST-010 — 跨瓦片调色板统一：主导色提取 + 捕捉(snap) + 调色板距离。
// 用真实 sharp 构造手搓的小合成 PNG 做像素级断言。sharp 只在 generators/ 下声明依赖，根 test/
// 无法直接裸 `import("sharp")` 解析到它（Node 按发起 import 的文件路径解析裸说明符），因此借
// createRequire 从 generators/ 目录解出 sharp 的绝对入口路径再动态 import——只用于测试自身
// 构造/解码 PNG；被测模块内部仍是自己的 `deps.sharp || (await import("sharp")).default` DI 路径
// （它们的文件本就位于 generators/map/src 下，裸 import 天然可解析，无需这个技巧）。
const requireFromGenerators = createRequire(
  new URL("../generators/package.json", import.meta.url),
);
async function loadSharp() {
  const sharpEntry = requireFromGenerators.resolve("sharp");
  const mod = await import(/* @vite-ignore */ pathToFileURL(sharpEntry).href);
  return mod.default;
}

async function encodePng(data: Buffer, width: number, height: number): Promise<Buffer> {
  const sharp = await loadSharp();
  return sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

async function decodePng(buf: Buffer) {
  const sharp = await loadSharp();
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

/** 12x12 图像：上 1/3 纯红，中 1/3 纯绿，下 1/3 纯蓝，alpha 全 255。 */
function buildThreeBandImage(): Buffer {
  const size = 12;
  const data = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    let color: [number, number, number];
    if (y < size / 3) color = [255, 0, 0];
    else if (y < (2 * size) / 3) color = [0, 255, 0];
    else color = [0, 0, 255];
    for (let x = 0; x < size; x += 1) {
      const idx = (y * size + x) * 4;
      data[idx] = color[0];
      data[idx + 1] = color[1];
      data[idx + 2] = color[2];
      data[idx + 3] = 255;
    }
  }
  return data;
}

/** 构造一张"颜色都不在给定调色板中"的渐变图（用于 snapToPalette 测试）。 */
function buildGradientImage(size: number): Buffer {
  const data = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const idx = (y * size + x) * 4;
      // 奇数偏移的渐变值，故意避开常见量化边界，制造"调色板外"的颜色。
      data[idx] = (x * 17 + 3) % 256;
      data[idx + 1] = (y * 23 + 5) % 256;
      data[idx + 2] = ((x + y) * 11 + 7) % 256;
      data[idx + 3] = 200; // 非 255 的 alpha，验证 alpha 被保留
    }
  }
  return data;
}

describe("extractDominantPalette：手搓三色带图 → 前三名即三色（粗量化后）", () => {
  it("(a) top-3 (colors=3) 命中红/绿/蓝的量化等价色", async () => {
    const raw = buildThreeBandImage();
    const png = await encodePng(raw, 12, 12);

    const palette = await extractDominantPalette(png, { colors: 3, sampleStep: 1 });

    expect(palette).toHaveLength(3);
    const asSet = new Set(palette.map(([r, g, b]) => `${r},${g},${b}`));
    // 纯色 255/0/0 等经 8 的倍数量化后仍是自身（255 round到 256→再clamp到255；0 保持 0）。
    expect(asSet.has("255,0,0") || asSet.has("256,0,0")).toBe(true);
    expect(asSet.has("0,255,0")).toBe(true);
    expect(asSet.has("0,0,255")).toBe(true);
  });
});

describe("snapToPalette：每个输出像素都精确落在调色板颜色上，且保留 alpha/尺寸", () => {
  it("(b) 调色板外的渐变图 → 全部像素捕捉后严格等于某个调色板颜色；alpha/尺寸不变", async () => {
    const size = 16;
    const raw = buildGradientImage(size);
    const png = await encodePng(raw, size, size);

    const palette: Array<[number, number, number]> = [
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
      [128, 128, 128],
      [255, 255, 0],
    ];

    const outPng = await snapToPalette(png, palette, {});
    const decoded = await decodePng(outPng);

    expect(decoded.width).toBe(size);
    expect(decoded.height).toBe(size);

    const paletteSet = new Set(palette.map(([r, g, b]) => `${r},${g},${b}`));
    const pixels = size * size;
    for (let p = 0; p < pixels; p += 1) {
      const base = p * decoded.channels;
      const r = decoded.data[base];
      const g = decoded.data[base + 1];
      const b = decoded.data[base + 2];
      const a = decoded.data[base + 3];
      expect(paletteSet.has(`${r},${g},${b}`), `pixel ${p} = ${r},${g},${b}`).toBe(true);
      // alpha 原样保留（输入构造时恒为 200）。
      expect(a).toBe(200);
    }
  });

  it("(c) 决定论：同输入+同调色板两次调用字节完全一致", async () => {
    const size = 20;
    const raw = buildGradientImage(size);
    const png = await encodePng(raw, size, size);
    const palette: Array<[number, number, number]> = [
      [10, 20, 30],
      [200, 210, 220],
      [100, 100, 100],
    ];

    const outA = await snapToPalette(png, palette, {});
    const outB = await snapToPalette(png, palette, {});

    expect(Buffer.compare(outA, outB)).toBe(0);
  });

  it("空调色板抛错", async () => {
    const png = await encodePng(buildGradientImage(4), 4, 4);
    await expect(snapToPalette(png, [], {})).rejects.toThrow();
  });
});

describe("paletteDistance：相同→0，差异大→大，度量合理", () => {
  it("(d) 相同调色板 -> 0；纯黑 vs 纯白 -> 较大距离；不同大小的调色板也能算", () => {
    const paletteA: Array<[number, number, number]> = [
      [0, 0, 0],
      [255, 255, 255],
    ];
    expect(paletteDistance(paletteA, paletteA)).toBe(0);

    const black: Array<[number, number, number]> = [[0, 0, 0]];
    const white: Array<[number, number, number]> = [[255, 255, 255]];
    const dist = paletteDistance(black, white);
    // sqrt(255^2*3) ≈ 441.67
    expect(dist).toBeGreaterThan(400);

    // 空数组 -> 0（安全默认，非崩溃）。
    expect(paletteDistance([], white)).toBe(0);
    expect(paletteDistance(black, [])).toBe(0);

    // 非对称性文档化行为：A 单点在 B 附近但 B 有额外远点，distance(A,B) 应该仍以"A 到 B 最近点"计算，
    // 与 distance(B,A)（B 的每个点到 A 最近点的平均）不必相等。
    const near: Array<[number, number, number]> = [[10, 10, 10]];
    const mixed: Array<[number, number, number]> = [
      [10, 10, 10],
      [250, 250, 250],
    ];
    const distNearToMixed = paletteDistance(near, mixed); // near 唯一点最近就是 mixed 里的 [10,10,10] -> 0
    const distMixedToNear = paletteDistance(mixed, near); // mixed 里 [250,250,250] 离 near 很远，会拉高均值
    expect(distNearToMixed).toBe(0);
    expect(distMixedToNear).toBeGreaterThan(distNearToMixed);
  });
});
