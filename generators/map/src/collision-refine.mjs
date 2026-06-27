// generators/map/src/collision-refine.mjs
// WX-GEN-REQ-006 — 颜色启发式碰撞精修（B）：对返回图按逐格主色补判水/建筑为阻挡，
// 与布局碰撞**保守合并**（只增阻挡、不打通既有阻挡），并**保护缝路/portal 格保持可走**（保连通）。
// 纯函数、注入像素、离线可测、可降级（像素缺失/尺寸不符 → 原样返回布局碰撞）。

// 逐格取该 tile 中心像素，判定是否"疑似阻挡色"（蓝水 / 深暗建筑屋顶）。
function isBlockedColor(r, g, b) {
  // 水：蓝明显大于红绿。
  if (b > 110 && b > r + 25 && b > g + 15) return true;
  // 建筑/深色块：整体偏暗且不偏绿（避免把暗草地误判）。
  const max = Math.max(r, g, b);
  const isDark = max < 95;
  const greenish = g > r + 10 && g > b + 10;
  if (isDark && !greenish) return true;
  return false;
}

/**
 * @param {number[][]} baseCollision  布局导出的 0/1 碰撞（1=阻挡）
 * @param {{ width:number, height:number, data:Uint8Array|Buffer, channels?:number }} pixels  RGBA/RGB 像素（如 sharp raw）
 * @param {{ tileSize:number, protectedCells?: Array<{x:number,y:number}> }} opts
 *   protectedCells：缝路/portal 格（即便疑似阻挡也保持可走，保连通）
 * @returns {number[][]}  精修后的碰撞（与 base 同形）
 */
export function refineCollisionByColor(baseCollision, pixels, opts = {}) {
  const gh = baseCollision.length;
  const gw = gh > 0 ? baseCollision[0].length : 0;
  const tile = opts.tileSize || 8;
  // 降级：像素缺失/尺寸不符 → 原样返回（深拷贝，避免外部误改）。
  const ok =
    pixels &&
    pixels.data &&
    pixels.width === gw * tile &&
    pixels.height === gh * tile &&
    pixels.data.length >= pixels.width * pixels.height * (pixels.channels || 4);
  if (!ok) return baseCollision.map((row) => row.slice());

  const ch = pixels.channels || 4;
  const W = pixels.width;
  const protectedSet = new Set((opts.protectedCells || []).map((c) => `${c.x},${c.y}`));

  const out = baseCollision.map((row) => row.slice());
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      if (out[gy][gx] === 1) continue; // 只增不减：已阻挡的不动。
      if (protectedSet.has(`${gx},${gy}`)) continue; // 保护缝路/portal。
      // 取该 tile 中心像素。
      const px = gx * tile + (tile >> 1);
      const py = gy * tile + (tile >> 1);
      const o = (py * W + px) * ch;
      const r = pixels.data[o];
      const g = pixels.data[o + 1];
      const b = pixels.data[o + 2];
      if (isBlockedColor(r, g, b)) out[gy][gx] = 1;
    }
  }
  return out;
}

export { isBlockedColor };
