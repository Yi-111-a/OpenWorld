// 碰撞网格清洗(修"空气墙"卡死):对已组装世界的每格 walkgrid 做确定性后处理。
//   ① 去斑:被可走区完全包围、面积 ≤ MAX_SPECK 的阻挡孤岛 → 可走(街道上的空气墙补丁)
//   ② 去刺/拓宽:8 邻里 ≥6 格可走的阻挡格 → 可走(迭代 2 轮,消 1 格宽窄咽喉与毛刺)
//   ③ 连通修复:所有可走区连回最大块(复用 fix-pertile-connectivity 的算法)
//   ④ 回写 05-walkable-grid.json + 06-final.tmj 的 collision 层
// 注意:只放宽、不收紧(绝不把可走改成阻挡),portal/落点全部保持有效。
//   node generators/worldgen/clean-walkgrid.mjs <worldDir>
import { readFileSync, writeFileSync, readdirSync, existsSync } from "fs";
import { join } from "path";

const MAX_SPECK = 8; // ≤8 格的孤岛视为噪声(垃圾袋/路面花纹被误判)
const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const N8 = [...N4, [1, 1], [1, -1], [-1, 1], [-1, -1]];

function comps(grid, N, val) {
  const c = Array.from({ length: N }, () => new Array(N).fill(-1));
  const out = [];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    if (grid[y][x] !== val || c[y][x] !== -1) continue;
    const id = out.length; const cells = []; const q = [[x, y]]; c[y][x] = id;
    let touchesBorder = false;
    while (q.length) {
      const [cx, cy] = q.pop(); cells.push([cx, cy]);
      if (cx === 0 || cy === 0 || cx === N - 1 || cy === N - 1) touchesBorder = true;
      for (const [dx, dy] of N4) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
        if (grid[ny][nx] === val && c[ny][nx] === -1) { c[ny][nx] = id; q.push([nx, ny]); }
      }
    }
    out.push({ id, cells, touchesBorder });
  }
  return out;
}

// ③ 连通修复(等价 fix-pertile-connectivity.mjs 的 fixGrid)
function fixConnectivity(grid, N) {
  const walkComps = () => comps(grid, N, 0);
  let carved = 0;
  for (let guard = 0; guard < 400; guard++) {
    const cs = walkComps(); if (cs.length <= 1) break;
    cs.sort((a, b) => b.cells.length - a.cells.length);
    const main = new Set(cs[0].cells.map(([x, y]) => y * N + x));
    const seed = cs[1].cells[0];
    const prev = new Map(); const key = (x, y) => y * N + x;
    prev.set(key(...seed), -1); const q = [seed]; let qi = 0, tgt = null;
    while (qi < q.length) {
      const [x, y] = q[qi++];
      if (main.has(key(x, y))) { tgt = [x, y]; break; }
      for (const [dx, dy] of N4) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
        const k = key(nx, ny); if (prev.has(k)) continue;
        prev.set(k, key(x, y)); q.push([nx, ny]);
      }
    }
    if (!tgt) break;
    let ck = key(...tgt);
    while (ck !== -1 && ck !== undefined) {
      const x = ck % N, y = (ck - x) / N;
      if (grid[y][x] === 1) { grid[y][x] = 0; carved++; }
      ck = prev.get(ck);
    }
  }
  return carved;
}

export function cleanGrid(grid, N) {
  let despeck = 0, widen = 0;
  // ① 去斑:小阻挡孤岛(不贴图缘,四邻全被可走域包围)
  for (const comp of comps(grid, N, 1)) {
    if (comp.touchesBorder || comp.cells.length > MAX_SPECK) continue;
    for (const [x, y] of comp.cells) { grid[y][x] = 0; despeck++; }
  }
  // ② 去刺/拓宽:8 邻 ≥6 可走的阻挡格 → 可走,迭代 2 轮
  for (let it = 0; it < 2; it++) {
    const flips = [];
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      if (grid[y][x] !== 1) continue;
      let free = 0;
      for (const [dx, dy] of N8) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
        if (grid[ny][nx] === 0) free++;
      }
      if (free >= 6) flips.push([x, y]);
    }
    for (const [x, y] of flips) grid[y][x] = 0;
    widen += flips.length;
  }
  const carved = fixConnectivity(grid, N);
  return { despeck, widen, carved };
}

const worldDir = process.argv[2];
if (worldDir) {
  const mapDir = join(worldDir, "map");
  for (const cell of readdirSync(mapDir)) {
    const wgPath = join(mapDir, cell, "05-walkable-grid.json");
    const tmjPath = join(mapDir, cell, "06-final.tmj");
    if (!existsSync(wgPath)) continue;
    const wg = JSON.parse(readFileSync(wgPath, "utf8"));
    const N = wg.gridWidth;
    const before = wg.grid.flat().filter((v) => v === 0).length;
    const r = cleanGrid(wg.grid, N);
    const after = wg.grid.flat().filter((v) => v === 0).length;
    writeFileSync(wgPath, JSON.stringify(wg));
    // 回写 TMJ collision(等价 fix-tmj-collision.mjs)
    if (existsSync(tmjPath)) {
      const tmj = JSON.parse(readFileSync(tmjPath, "utf8"));
      const col = tmj.layers.find((l) => l.name === "collision" && l.type === "tilelayer");
      if (col) {
        const gid = (col.data || []).find((v) => v !== 0) || 1;
        const data = new Array(N * N);
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) data[y * N + x] = wg.grid[y][x] === 1 ? gid : 0;
        col.data = data;
        writeFileSync(tmjPath, JSON.stringify(tmj));
      }
    }
    console.log(`${cell}: 去斑${r.despeck} 拓宽${r.widen} 凿通${r.carved} | 可走 ${before}→${after} (${((after / (N * N)) * 100) | 0}%)`);
  }
  console.log("[clean-walkgrid] ✓ 完成。刷新页面生效(服务端热读、客户端重新拉 TMJ)。");
}
