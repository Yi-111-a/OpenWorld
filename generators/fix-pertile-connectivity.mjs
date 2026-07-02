// 逐格连通性修复:每格 64×64 可走网格内部,所有可走区必须连到该格最大可走块(否则房间在单格里进不去)。
// 之前的连通修复是在拼合大网格上做的,但游戏里 9 格独立、只靠 portal 互通 → 需按单格重修。
// 更新每格 05-walkable-grid.json + 同步重写 TMJ collision 层。原地改 daguanyuan-play。
//   node generators/fix-pertile-connectivity.mjs
import { fileURLToPath } from "url";
import { dirname, join } from "path";
const __dirname = dirname(fileURLToPath(import.meta.url));
const { readFileSync, writeFileSync, readdirSync } = await import("fs");
const MAPDIR = join(__dirname, "../output/worlds/daguanyuan-play/map");
const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];

function fixGrid(grid, N) {
  const comps = () => {
    const c = Array.from({ length: N }, () => new Array(N).fill(-1)); let n = 0; const sz = [];
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      if (grid[y][x] !== 0 || c[y][x] !== -1) continue; const id = n++; let s = 0; const q = [[x, y]]; c[y][x] = id;
      while (q.length) { const [cx, cy] = q.pop(); s++; for (const [dx, dy] of N4) { const nx = cx + dx, ny = cy + dy; if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue; if (grid[ny][nx] === 0 && c[ny][nx] === -1) { c[ny][nx] = id; q.push([nx, ny]); } } }
      sz.push(s);
    }
    return { c, sz, n };
  };
  const before = comps().n; let carved = 0;
  for (let guard = 0; guard < 400; guard++) {
    const { c, sz, n } = comps(); if (n <= 1) break;
    let main = 0; for (let i = 1; i < sz.length; i++) if (sz[i] > sz[main]) main = i;
    let seed = null; for (let y = 0; y < N && !seed; y++) for (let x = 0; x < N; x++) { if (c[y][x] >= 0 && c[y][x] !== main) { seed = [x, y]; break; } }
    if (!seed) break;
    const prev = new Map(); const key = (x, y) => y * N + x; prev.set(key(seed[0], seed[1]), -1); const q = [seed]; let qi = 0, tgt = null;
    while (qi < q.length) { const [x, y] = q[qi++]; if (c[y][x] === main) { tgt = [x, y]; break; } for (const [dx, dy] of N4) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue; const k = key(nx, ny); if (prev.has(k)) continue; prev.set(k, key(x, y)); q.push([nx, ny]); } }
    if (!tgt) break;
    let ck = key(tgt[0], tgt[1]); while (ck !== -1 && ck !== undefined) { const x = ck % N, y = (ck - x) / N; if (grid[y][x] === 1) { grid[y][x] = 0; carved++; } ck = prev.get(ck); }
  }
  return { before, after: comps().n, carved };
}

for (const cell of readdirSync(MAPDIR)) {
  const dir = join(MAPDIR, cell); let wg, tmj;
  try { wg = JSON.parse(readFileSync(join(dir, "05-walkable-grid.json"), "utf8")); tmj = JSON.parse(readFileSync(join(dir, "06-final.tmj"), "utf8")); } catch { continue; }
  const N = wg.gridWidth; const r = fixGrid(wg.grid, N);
  writeFileSync(join(dir, "05-walkable-grid.json"), JSON.stringify(wg));
  const col = tmj.layers.find((l) => l.name === "collision" && l.type === "tilelayer");
  if (col) { const gid = (col.data || []).find((v) => v !== 0) || 1; const data = new Array(N * N); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) data[y * N + x] = wg.grid[y][x] === 1 ? gid : 0; col.data = data; writeFileSync(join(dir, "06-final.tmj"), JSON.stringify(tmj)); }
  const walk = wg.grid.flat().filter((v) => v === 0).length;
  console.log(`  ${cell}: 连通块 ${r.before}→${r.after}, 单格凿开 ${r.carved} 格, 可走 ${(walk / (N * N) * 100) | 0}%`);
}
console.log("[fix-pertile] ✓ 逐格连通修复完成。刷新页面即生效。");
