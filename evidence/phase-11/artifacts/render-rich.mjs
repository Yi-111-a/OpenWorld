import { buildGridLayout, PALETTE } from "../../../generators/map/src/grid-world.mjs";
import { encodePng } from "../../../generators/map/src/multi-map-runner.mjs";
import { writeFileSync, readFileSync } from "fs";
const design = JSON.parse(readFileSync(process.argv[2], "utf8"));
const TS = Number(process.argv[4] || 8);
const L = buildGridLayout(design, { rich: true, seed: design.seed || 271828 });
const big = L.gridW, W = big * TS;
const buf = Buffer.alloc(W * W * 4);
for (let y = 0; y < big; y++) for (let x = 0; x < big; x++) {
  const c = PALETTE[L.grid[y][x]] || [255, 0, 255];
  for (let dy = 0; dy < TS; dy++) for (let dx = 0; dx < TS; dx++) { const i = ((y*TS+dy)*W + (x*TS+dx)) * 4; buf[i]=c[0]; buf[i+1]=c[1]; buf[i+2]=c[2]; buf[i+3]=255; }
}
// 块接缝线
for (let k = 1; k < L.n; k++) { const s = k * L.blk; for (let p = 0; p < W; p++) for (const [xx,yy] of [[s*TS,p],[p,s*TS]]) if (xx<W&&yy<W){ const i=(yy*W+xx)*4; buf[i]=40;buf[i+1]=20;buf[i+2]=20;buf[i+3]=255; } }
writeFileSync(process.argv[3], encodePng(W, W, buf));
console.log("rendered", W+"x"+W, "blocked", (L.blockedRatio*100).toFixed(0)+"%", "playability", L.playability.ok, "mean", L.playability.meanScore);
