import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { describe, it, expect } from "vitest";
import {
  normalizePixelGrid,
  recommendLogicalPx,
} from "../generators/map/src/pixel-normalizer.mjs";

// WX-MAP-REQ-010 / WX-GEN-TEST-010 — 像素颗粒统一（downscale->upscale 往返）+ 逻辑像素推荐。
//
// 用真实 sharp（安装在 generators/node_modules 下）构造手搓的小合成 PNG，验证尺寸往返、
// "分块变粗"效果与确定性。sharp 只在 generators/ 下声明依赖、根 test/ 无法直接裸 `import("sharp")`
// 解析到它（Node 按发起 import 的文件路径解析裸说明符），因此这里借 createRequire 从
// generators/ 目录解出 sharp 的绝对入口路径再动态 import——只用于测试自身构造/解码 PNG，
// 被测模块内部仍是自己的 `deps.sharp || (await import("sharp")).default` DI 路径
// （它们的文件本就位于 generators/map/src 下，裸 import 天然可解析，无需这个技巧）。
const requireFromGenerators = createRequire(
  new URL("../generators/package.json", import.meta.url),
);
async function loadSharp() {
  const sharpEntry = requireFromGenerators.resolve("sharp");
  const mod = await import(/* @vite-ignore */ pathToFileURL(sharpEntry).href);
  return mod.default;
}

/** 用 sharp 把手搓的 RGBA 原始像素编码为 PNG buffer。 */
async function encodePng(data: Buffer, width: number, height: number): Promise<Buffer> {
  const sharp = await loadSharp();
  return sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

/** 解码 PNG 为 {data, width, height, channels}（ensureAlpha 保证 4 通道）。 */
async function decodePng(buf: Buffer) {
  const sharp = await loadSharp();
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

/** 构造一张 size×size 的"随机噪声"图：每个像素独立地从一小组差异较大的颜色中选取（确定性伪随机，无 Math.random）。 */
function buildNoisyImage(size: number): Buffer {
  const data = Buffer.alloc(size * size * 4);
  const palette: Array<[number, number, number]> = [
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
    [255, 255, 0],
    [0, 255, 255],
    [255, 0, 255],
    [255, 255, 255],
    [0, 0, 0],
  ];
  // 确定性伪随机序列（线性同余），避免 Math.random（红线：禁止未播种随机进决定论路径）。
  let seed = 12345;
  const next = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed;
  };
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const idx = (y * size + x) * 4;
      // LCG 低位周期性差（尤其配合小取模），取高位（>>> 16）做索引以获得更接近真随机的分布。
      const [r, g, b] = palette[(next() >>> 16) % palette.length];
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 255;
    }
  }
  return data;
}

/** 统计一张解码图里"相邻像素（右邻+下邻）颜色不同"的过渡次数，越少说明图像越"分块"。 */
function countAdjacentTransitions(data: Buffer, width: number, height: number, channels: number): number {
  let transitions = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * channels;
      if (x + 1 < width) {
        const rIdx = idx + channels;
        if (
          data[idx] !== data[rIdx] ||
          data[idx + 1] !== data[rIdx + 1] ||
          data[idx + 2] !== data[rIdx + 2]
        ) {
          transitions += 1;
        }
      }
      if (y + 1 < height) {
        const dIdx = idx + width * channels;
        if (
          data[idx] !== data[dIdx] ||
          data[idx + 1] !== data[dIdx + 1] ||
          data[idx + 2] !== data[dIdx + 2]
        ) {
          transitions += 1;
        }
      }
    }
  }
  return transitions;
}

describe("normalizePixelGrid：尺寸往返 + 分块效果 + 决定论", () => {
  it("(a) 返回的 PNG 解码回 fromPx×fromPx（与输入同尺寸）", async () => {
    const fromPx = 64;
    const raw = buildNoisyImage(fromPx);
    const inputPng = await encodePng(raw, fromPx, fromPx);

    const outPng = await normalizePixelGrid(inputPng, { fromPx, logicalPx: 16 });
    const decoded = await decodePng(outPng);

    expect(decoded.width).toBe(fromPx);
    expect(decoded.height).toBe(fromPx);
  });

  it("(b) 归一化后相邻像素过渡次数应显著少于原始噪声图（验证确实被'分块'）", async () => {
    const fromPx = 64;
    const logicalPx = 16;
    const raw = buildNoisyImage(fromPx);
    const inputPng = await encodePng(raw, fromPx, fromPx);

    const before = await decodePng(inputPng);
    const transitionsBefore = countAdjacentTransitions(before.data, before.width, before.height, before.channels);

    const outPng = await normalizePixelGrid(inputPng, { fromPx, logicalPx });
    const after = await decodePng(outPng);
    const transitionsAfter = countAdjacentTransitions(after.data, after.width, after.height, after.channels);

    expect(transitionsAfter).toBeLessThan(transitionsBefore);
  });

  it("(c) recommendLogicalPx：纯数学场景（含夹取）", () => {
    // 2048px 图，期望每个逻辑格约 32px -> 2048/32 = 64。
    expect(recommendLogicalPx(2048, 32)).toBe(64);
    // 2048px 图，期望每个逻辑格约 8px -> 2048/8 = 256。
    expect(recommendLogicalPx(2048, 8)).toBe(256);
    // 期望格子极大（比如 targetCellPx 接近 fromPx）-> 商很小 -> 被夹到下界 64。
    expect(recommendLogicalPx(2048, 2048)).toBe(64);
    // 期望格子极小（targetCellPx=1）-> 商等于 fromPx -> 夹到上界 fromPx。
    expect(recommendLogicalPx(512, 1)).toBe(512);
    // 512px 图，targetCellPx=16 -> 512/16=32 -> 小于下界 64，被夹到 64。
    expect(recommendLogicalPx(512, 16)).toBe(64);
  });

  it("(d) 决定论：同输入两次调用 normalizePixelGrid 字节完全一致", async () => {
    const fromPx = 48;
    const raw = buildNoisyImage(fromPx);
    const inputPng = await encodePng(raw, fromPx, fromPx);

    const outA = await normalizePixelGrid(inputPng, { fromPx, logicalPx: 12 });
    const outB = await normalizePixelGrid(inputPng, { fromPx, logicalPx: 12 });

    expect(Buffer.compare(outA, outB)).toBe(0);
  });

  it("非法 fromPx/logicalPx 抛出", async () => {
    const png = await encodePng(buildNoisyImage(8), 8, 8);
    await expect(normalizePixelGrid(png, { fromPx: 0, logicalPx: 4 })).rejects.toThrow();
    await expect(normalizePixelGrid(png, { fromPx: 8, logicalPx: -1 })).rejects.toThrow();
  });
});
