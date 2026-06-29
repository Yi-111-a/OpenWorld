// generators/map/src/grid-world-cli.mjs
// 九宫格世界渲染 CLI（用 sharp）。输入 AI 设计 JSON → 结构草图 + 切块 + 连通性报告。
//   node generators/map/src/grid-world-cli.mjs <design.json> <outDir> [tilePx]
// 设计 JSON 由 prompts/grid-design.md / 工作流 grid-world-design 产出（见 GRID_WORLD.md）。
import sharp from "sharp";
import { readFileSync } from "fs";
import { buildGridLayout, PALETTE } from "./grid-world.mjs";

const designPath = process.argv[2];
const outDir = process.argv[3];
const TS = Number(process.argv[4] || 4);
if (!designPath || !outDir) { console.error("用法: node grid-world-cli.mjs <design.json> <outDir> [tilePx]"); process.exit(1); }

const design = JSON.parse(readFileSync(designPath, "utf8"));
const L = buildGridLayout(design);
const big = L.gridW, W = big * TS;

const buf = Buffer.alloc(W * W * 4);
for (let y = 0; y < big; y++) for (let x = 0; x < big; x++) {
  const c = PALETTE[L.grid[y][x]] || [255, 0, 255];
  for (let dy = 0; dy < TS; dy++) for (let dx = 0; dx < TS; dx++) { const i = ((y*TS+dy)*W + (x*TS+dx)) * 4; buf[i]=c[0]; buf[i+1]=c[1]; buf[i+2]=c[2]; buf[i+3]=255; }
}
// 块接缝线
for (let k = 1; k < L.n; k++) { const s = k * L.blk; for (let p = 0; p < W; p++) for (const [xx, yy] of [[s*TS, p], [p, s*TS]]) if (xx < W && yy < W) { const i = (yy*W+xx)*4; buf[i]=60; buf[i+1]=30; buf[i+2]=30; buf[i+3]=255; } }
// 传送口红点
for (const p of L.portals) for (let dy=-4; dy<=4; dy++) for (let dx=-4; dx<=4; dx++) { if (dx*dx+dy*dy>16) continue; const x=p.x*TS+dx, y=p.y*TS+dy; if (x<0||y<0||x>=W||y>=W) continue; const i=(y*W+x)*4; buf[i]=235; buf[i+1]=25; buf[i+2]=25; buf[i+3]=255; }

await sharp(buf, { raw: { width: W, height: W, channels: 4 } }).png().toFile(`${outDir}/grid-sketch.png`);
const bpx = L.blk * TS;
for (let r = 0; r < L.n; r++) for (let c = 0; c < L.n; c++)
  await sharp(buf, { raw: { width: W, height: W, channels: 4 } }).extract({ left: c*bpx, top: r*bpx, width: bpx, height: bpx }).png().toFile(`${outDir}/block-${r}-${c}.png`);

console.log(`[grid-world] ${L.worldName || "world"} — ${L.n}×${L.n} 格:`);
for (const c of L.cells) console.log(`  (${c.row},${c.col}) ${c.area || ""} [${c.kind}] ⇿ ${(c.connects || []).join("")}`);
console.log(`[grid-world] 传送口 ${L.portals.length}; 阻挡 ${(L.blockedRatio*100).toFixed(0)}%`);
const cn = L.connectivity;
console.log(`[grid-world] 传送口图: ${cn.nodeCount} 格 / ${cn.edgeCount} 边 → ` + (cn.allReachable ? "✓ 全连通(每格可达)" : `✗ 到不了: ${cn.unreachable.join(" ")}`));
console.log(`[grid-world] -> ${outDir} (grid-sketch.png + ${L.n*L.n} 块)`);
