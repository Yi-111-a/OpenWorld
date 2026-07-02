import { describe, it, expect } from "vitest";
import { edgeAlpha, featherAlphaAt } from "./feather";

describe("feather：单边 alpha 线性渐变", () => {
  it("featherPct=0 → 恒为 1（不羽化）", () => {
    expect(edgeAlpha(0, 0)).toBe(1);
    expect(edgeAlpha(50, 0)).toBe(1);
  });
  it("距边 0% → 0，达到 featherPct% → 1，中间线性", () => {
    expect(edgeAlpha(0, 20)).toBe(0);
    expect(edgeAlpha(10, 20)).toBeCloseTo(0.5, 6);
    expect(edgeAlpha(20, 20)).toBe(1);
    expect(edgeAlpha(30, 20)).toBe(1); // 超过羽化深度 → 全不透明
  });
});

describe("feather：二维 alpha 乘子", () => {
  it("无羽化 → 处处 1", () => {
    const f = { top: 0, right: 0, bottom: 0, left: 0 };
    expect(featherAlphaAt(0, 0, 100, 100, f)).toBe(1);
    expect(featherAlphaAt(50, 50, 100, 100, f)).toBe(1);
  });
  it("左边羽化 20% → 最左像素 alpha=0，中心=1", () => {
    const f = { top: 0, right: 0, bottom: 0, left: 20 };
    expect(featherAlphaAt(0, 50, 100, 100, f)).toBe(0);       // x=0 最左边
    expect(featherAlphaAt(99, 50, 100, 100, f)).toBe(1);      // 最右
    expect(featherAlphaAt(50, 50, 100, 100, f)).toBe(1);      // 中间已过 20%
  });
  it("角落两边羽化相乘 → 比单边淡出更快", () => {
    const f = { top: 20, right: 0, bottom: 0, left: 20 };
    const corner = featherAlphaAt(5, 5, 100, 100, f); // 靠左上角
    const edge = featherAlphaAt(5, 50, 100, 100, f);  // 只靠左
    expect(corner).toBeLessThan(edge);
  });
});
