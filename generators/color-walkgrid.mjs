// 颜色分类可走网格(纯算法,无 API)。逐像素判可走/阻挡,再按 N×N 多数表决。
//   node generators/color-walkgrid.mjs [tileImg] [outDir] [gridN]
import { fileURLToPath } from "url";
import { dirname, join } from "path";
const __dirname = dirname(fileURLToPath(import.meta.url));
const { readFileSync, writeFileSync, mkdirSync } = await import("fs");
const sharp = (await import("sharp")).default;

const tilePath = process.argv[2] || "C:\\Users\\yiyin\\Downloads\\ChatGPT Image 2026年7月1日 17_34_16.png";
const OUT = process.argv[3] || "output/walkgrid-color";
const N = Number(process.argv[4] || 64);
mkdirSync(OUT, { recursive: true });

const src = await sharp(readFileSync(tilePath)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const { data, info } = src;
const W = info.width, H = info.height, ch = info.channels;

// 逐像素:可走=米色暖调铺装/室内地板;阻挡=深灰墙/蓝水/绿树/灰岩/粉红花。
function isWalkable(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), sat = mx - mn, warm = r - b;
  if (mx < 110) return false;                     // 暗:墙/暗家具/阴影
  if (b > r + 16 && b >= g - 4) return false;      // 蓝:水
  if (g > r + 14 && g > b + 8) return false;       // 绿:树/草/灌木
  if (r > g + 42 && r > b + 28) return false;      // 强红/粉:花丛
  if (sat < 26 && warm < 10 && mx < 185) return false; // 中性/偏冷灰:假山/石(非暖调)
  if (mx > 150 && warm >= 6) return true;          // 暖亮米色:铺装/地板 → 可走
  if (mx > 188 && warm >= -4) return true;         // 很亮的浅石 → 可走
  return false;                                    // 保守:其余判挡
}

// 累计每个网格格的可走像素比例
const cnt = new Int32Array(N * N), wlk = new Int32Array(N * N);
for (let y = 0; y < H; y++) {
  const gy = Math.min(N - 1, Math.floor(y * N / H));
  for (let x = 0; x < W; x++) {
    const i = (y * W + x) * ch;
    const gi = gy * N + Math.min(N - 1, Math.floor(x * N / W));
    cnt[gi]++;
    if (isWalkable(data[i], data[i + 1], data[i + 2])) wlk[gi]++;
  }
}
const grid = [];
for (let gy = 0; gy < N; gy++) { const row = []; for (let gx = 0; gx < N; gx++) { const gi = gy * N + gx; row.push(wlk[gi] / (cnt[gi] || 1) >= 0.45 ? 0 : 1); } grid.push(row); }
const walk = grid.flat().filter((v) => v === 0).length;
console.log(`[color] ${N}×${N} 可走 ${walk}/${N * N} (${((walk / (N * N)) * 100) | 0}%)`);

writeFileSync(join(OUT, "05-walkable-grid.json"), JSON.stringify({ gridWidth: N, gridHeight: N, tileSize: Math.round(W / N), grid }));

// 叠加可视化
const cell = 12, ovW = N * cell, rgba = Buffer.alloc(ovW * ovW * 4);
for (let gy = 0; gy < N; gy++) for (let gx = 0; gx < N; gx++) { const b = grid[gy][gx] === 1; for (let py = 0; py < cell; py++) for (let px = 0; px < cell; px++) { const k = ((gy * cell + py) * ovW + (gx * cell + px)) * 4; rgba[k] = b ? 220 : 40; rgba[k + 1] = b ? 30 : 200; rgba[k + 2] = 40; rgba[k + 3] = b ? 95 : 60; } }
const ov = await sharp(rgba, { raw: { width: ovW, height: ovW, channels: 4 } }).resize(W, H, { kernel: "nearest" }).png().toBuffer();
await sharp(readFileSync(tilePath)).composite([{ input: ov, left: 0, top: 0 }]).png().toFile(join(OUT, "_walk_overlay.png"));
console.log(`[color] ✓ -> ${OUT}/_walk_overlay.png & 05-walkable-grid.json`);
