import { describe, it, expect } from "vitest";
import { createRequire } from "module";
import { pathToFileURL } from "url";
// 带上下文的分块切片（每 tile 向外多裁一圈邻居像素，供后续拼图/去接缝步骤）。
// computeContextRect 是纯几何（无 sharp）；sliceWithContext 用 sharp-DI（注入真实 sharp）。
//
// 说明：sharp 只安装在 generators/ 下的 node_modules（root 无 sharp），
// 且 Node ESM 按"发起 import 的模块自身文件位置"解析包，而非按目录嵌套关系，
// 所以 test/ 下无法直接 `import("sharp")`。用 createRequire(定位到 generators/map/src 下的一个文件)
// + require.resolve("sharp") + pathToFileURL 取得真实 sharp 的可 import 路径（镜像 sharp-only-in-generators 的既有约定），
// 这样本测试用【真实 sharp】做 sliceWithContext 的集成校验，而不仅是 fake sharp。
import { computeContextRect, computeTileRectInCrop, sliceWithContext } from "../generators/map/src/tile-context-slicer.mjs";

const requireFromGeneratorsMap = createRequire(new URL("../generators/map/src/tile-context-slicer.mjs", import.meta.url));
async function loadRealSharp() {
  const resolved = requireFromGeneratorsMap.resolve("sharp");
  return (await import(pathToFileURL(resolved).href)).default;
}

const n = 3, blk = 16, cellPx = 4; // tilePx = 64, worldPx = 192
const marginFraction = 0.15;
const margin = Math.round(blk * cellPx * marginFraction); // round(64*0.15)=10

describe("computeContextRect：纯几何，边距 + 世界边界夹紧", () => {
  it("内部 tile（row=1,col=1，不挨世界边）：矩形比自身 tile 边界四边都大约 marginFraction", () => {
    const opts = { n, blk, cellPx, marginFraction };
    const rect = computeContextRect(1, 1, opts);
    const tilePx = blk * cellPx;
    const tileLeft = 1 * tilePx, tileTop = 1 * tilePx;

    // 四边都应扩出约 margin。
    expect(rect.left).toBe(tileLeft - margin);
    expect(rect.top).toBe(tileTop - margin);
    expect(rect.width).toBe(tilePx + margin * 2);
    expect(rect.height).toBe(tilePx + margin * 2);

    // 严格大于自身 tile 尺寸。
    expect(rect.width).toBeGreaterThan(tilePx);
    expect(rect.height).toBeGreaterThan(tilePx);
  });

  it("角块（row=0,col=0）：夹紧不越界（left/top 不为负），且靠边两侧无边距、另两侧全边距（非对称）", () => {
    const opts = { n, blk, cellPx, marginFraction };
    const rect = computeContextRect(0, 0, opts);
    const tilePx = blk * cellPx;

    expect(rect.left).toBeGreaterThanOrEqual(0);
    expect(rect.top).toBeGreaterThanOrEqual(0);
    expect(rect.left).toBe(0); // 世界左边缘 → 夹紧为 0，无左边距
    expect(rect.top).toBe(0); // 世界上边缘 → 夹紧为 0，无上边距

    // 右/下两侧不挨世界边 → 保留全边距。
    expect(rect.width).toBe(tilePx + margin); // 只多了右侧的 margin，左侧被夹掉
    expect(rect.height).toBe(tilePx + margin);

    // 不超出世界边界。
    const worldPx = n * tilePx;
    expect(rect.left + rect.width).toBeLessThanOrEqual(worldPx);
    expect(rect.top + rect.height).toBeLessThanOrEqual(worldPx);
  });

  it("右下角块（row=n-1,col=n-1）：右/下夹紧，左/上保留边距", () => {
    const opts = { n, blk, cellPx, marginFraction };
    const rect = computeContextRect(n - 1, n - 1, opts);
    const tilePx = blk * cellPx;
    const worldPx = n * tilePx;
    const tileLeft = (n - 1) * tilePx, tileTop = (n - 1) * tilePx;

    expect(rect.left).toBe(tileLeft - margin);
    expect(rect.top).toBe(tileTop - margin);
    expect(rect.left + rect.width).toBe(worldPx); // 右边夹紧到世界边界
    expect(rect.top + rect.height).toBe(worldPx);
    expect(rect.width).toBeLessThan(tilePx + margin * 2); // 右侧无额外边距（非对称）
  });

  it("computeTileRectInCrop：内部 tile 的自身矩形在裁剪块内偏移恰为 margin，尺寸=tilePx", () => {
    const opts = { n, blk, cellPx, marginFraction };
    const tileRect = computeTileRectInCrop(1, 1, opts);
    const tilePx = blk * cellPx;
    expect(tileRect).toEqual({ left: margin, top: margin, width: tilePx, height: tilePx });
  });

  it("computeTileRectInCrop：角块(0,0) 自身矩形偏移为 0（因为裁剪块左上就是 tile 左上，无夹掉的边距）", () => {
    const opts = { n, blk, cellPx, marginFraction };
    const tileRect = computeTileRectInCrop(0, 0, opts);
    const tilePx = blk * cellPx;
    expect(tileRect).toEqual({ left: 0, top: 0, width: tilePx, height: tilePx });
  });
});

describe("sliceWithContext：sharp-DI 提取（注入真实 sharp，generators/ 下可用）", () => {
  it("返回 n*n 个裁剪块，且内部块/角块的 srcRect 与 computeContextRect 一致", async () => {
    const sharp = await loadRealSharp();
    const tilePx = blk * cellPx;
    const worldPx = n * tilePx;

    // 造一张 worldPx x worldPx 的纯色测试图（sharp create）。
    const srcBuf = await sharp({
      create: { width: worldPx, height: worldPx, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 1 } },
    }).png().toBuffer();

    const crops = await sliceWithContext(srcBuf, {
      imageWidth: worldPx, imageHeight: worldPx, n, blk, cellPx, marginFraction, deps: { sharp },
    });

    expect(crops).toHaveLength(n * n);

    const opts = { n, blk, cellPx, marginFraction };
    const interior = crops.find((c) => c.row === 1 && c.col === 1)!;
    expect(interior.srcRect).toEqual(computeContextRect(1, 1, opts));
    expect(interior.tileRectInCrop).toEqual(computeTileRectInCrop(1, 1, opts));
    expect(Buffer.isBuffer(interior.buffer)).toBe(true);

    const corner = crops.find((c) => c.row === 0 && c.col === 0)!;
    expect(corner.srcRect).toEqual(computeContextRect(0, 0, opts));
    expect(corner.tileRectInCrop).toEqual(computeTileRectInCrop(0, 0, opts));
    expect(Buffer.isBuffer(corner.buffer)).toBe(true);

    // 实际解码验证裁剪块像素尺寸与声明的 srcRect 一致。
    const interiorMeta = await sharp(interior.buffer).metadata();
    expect(interiorMeta.width).toBe(interior.srcRect.width);
    expect(interiorMeta.height).toBe(interior.srcRect.height);

    const cornerMeta = await sharp(corner.buffer).metadata();
    expect(cornerMeta.width).toBe(corner.srcRect.width);
    expect(cornerMeta.height).toBe(corner.srcRect.height);
  });
});
