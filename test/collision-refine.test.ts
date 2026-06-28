import { describe, it, expect } from "vitest";
import { refineCollisionByColor, isBlockedColor } from "../generators/map/src/collision-refine.mjs";

// WX-GEN-REQ-006 / WX-GEN-TEST-006 — 颜色启发式碰撞精修：水判阻挡 / 保护缝路 / 降级。

const TILE = 4;
// 构造一张 gw×gh 格、每格 TILE×TILE 的 RGBA 像素，按 colorFn(gx,gy) 取色。
function makePixels(gw: number, gh: number, colorFn: (gx: number, gy: number) => [number, number, number]) {
  const W = gw * TILE;
  const H = gh * TILE;
  const data = new Uint8Array(W * H * 4);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const [r, g, b] = colorFn(gx, gy);
      for (let yy = 0; yy < TILE; yy++) {
        for (let xx = 0; xx < TILE; xx++) {
          const o = ((gy * TILE + yy) * W + (gx * TILE + xx)) * 4;
          data[o] = r;
          data[o + 1] = g;
          data[o + 2] = b;
          data[o + 3] = 255;
        }
      }
    }
  }
  return { width: W, height: H, data, channels: 4 };
}

describe("isBlockedColor", () => {
  it("蓝色水判阻挡，绿色草不判阻挡", () => {
    expect(isBlockedColor(70, 120, 180)).toBe(true); // 水
    expect(isBlockedColor(90, 150, 90)).toBe(false); // 草
    expect(isBlockedColor(40, 40, 40)).toBe(true); // 深暗建筑
  });
});

describe("refineCollisionByColor", () => {
  it("明显蓝色水域格被补判阻挡（只增不减）", () => {
    const gw = 6;
    const gh = 4;
    const base = Array.from({ length: gh }, () => Array.from({ length: gw }, () => 0));
    // 左半草、右半水。
    const pixels = makePixels(gw, gh, (gx) => (gx >= 3 ? [60, 110, 190] : [90, 150, 90]));
    const out = refineCollisionByColor(base, pixels, { tileSize: TILE });
    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) {
        expect(out[gy][gx], `(${gx},${gy})`).toBe(gx >= 3 ? 1 : 0);
      }
    }
  });

  it("受保护的缝路/portal 格即便落在水色上仍保持可走", () => {
    const gw = 6;
    const gh = 4;
    const base = Array.from({ length: gh }, () => Array.from({ length: gw }, () => 0));
    const pixels = makePixels(gw, gh, () => [60, 110, 190]); // 全是水色
    const protectedCells = [{ x: 2, y: 1 }, { x: 4, y: 2 }];
    const out = refineCollisionByColor(base, pixels, { tileSize: TILE, protectedCells });
    expect(out[1][2]).toBe(0); // 受保护
    expect(out[2][4]).toBe(0); // 受保护
    expect(out[0][0]).toBe(1); // 非保护水格仍阻挡
  });

  it("不打通既有阻挡：base 已阻挡的格即便像素是草色仍阻挡", () => {
    const gw = 4;
    const gh = 2;
    const base = [
      [1, 0, 1, 0],
      [0, 1, 0, 1],
    ];
    const pixels = makePixels(gw, gh, () => [90, 150, 90]); // 全草
    const out = refineCollisionByColor(base, pixels, { tileSize: TILE });
    expect(out).toEqual(base); // 草色不新增阻挡，且既有阻挡保留
  });

  it("像素缺失/尺寸不符 → 返回与输入布局碰撞逐格相同（降级不抛）", () => {
    const base = [
      [0, 1],
      [1, 0],
    ];
    expect(refineCollisionByColor(base, null as never, { tileSize: TILE })).toEqual(base);
    const wrong = makePixels(99, 99, () => [0, 0, 255]); // 尺寸不符
    expect(refineCollisionByColor(base, wrong, { tileSize: TILE })).toEqual(base);
  });
});
