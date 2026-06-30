// generators/map/src/grid-slice.mjs
// WX-MAP-REQ-016 — 全局世界网格 → N×N 技术分块切片 + 由「道路穿越边界」派生 portal。
//
// 纯函数：无 sharp / 无 IO / 无 Math.random / 无 Date。同输入 → 同字节。
//
// 关键原则（去棋盘化）：N×N 仅是**技术分块**（文件 / 运行时加载 / 穿行 / AI 分块生成 / overlap 单位），
// 不是世界设计网格。道路/河流/地形/建筑都先在连续世界坐标里生成，再在此处切片。
// portal 不再钉死在边中点：扫描每条内部 tile 边界上「两侧皆为道路」的连续段，每段产一个 portal，
// 段中点取世界坐标 → 投影到相邻两 tile 的本地坐标（两侧精确对齐）；宽度 = 段长。
// 边界没有道路穿越 → 不产 portal（合法：该侧无门，玩家绕行）。

import { WALKABLE, T } from "./grid-content.mjs";

const TILE = 16; // 每格 tile 像素（与 bundle 一致）
const DIR2SIDE = { N: "north", S: "south", E: "east", W: "west" };
const OPP = { N: "S", S: "N", E: "W", W: "E" };

/** 世界格坐标 → tile 归属 + tile 本地格坐标。 */
export function worldToTile(x, y, blk) {
  return {
    row: Math.floor(y / blk), col: Math.floor(x / blk),
    lx: ((x % blk) + blk) % blk, ly: ((y % blk) + blk) % blk,
  };
}
/** tile 本地格坐标 → 世界格坐标。 */
export function tileToWorld(row, col, lx, ly, blk) {
  return { x: col * blk + lx, y: row * blk + ly };
}

/** 把世界网格切成 n×n 个 blk×blk 本地网格。tiles[row][col] = blk×blk number[][]（纯裁切，无重采样）。 */
export function sliceGridIntoTiles(grid, n, blk) {
  const tiles = [];
  for (let r = 0; r < n; r++) {
    const rowTiles = [];
    for (let c = 0; c < n; c++) {
      const sub = [];
      for (let y = 0; y < blk; y++) {
        const gr = new Array(blk);
        for (let x = 0; x < blk; x++) gr[x] = grid[r * blk + y][c * blk + x];
        sub.push(gr);
      }
      rowTiles.push(sub);
    }
    tiles.push(rowTiles);
  }
  return tiles;
}

/** 默认「道路」判据：portal 只在真实道路 / 桥穿越处产生（不把草地边界当门）。 */
export const isRoadTile = (v) => v === T.ROAD || v === T.BRIDGE;

// 从边界向内找第一处道路格（最多 maxStep 步），返回世界坐标轴值；找不到则回退 start。
function nearestRoadInward(grid, sx, sy, dx, dy, road, maxStep = 4) {
  for (let k = 0; k <= maxStep; k++) {
    const x = sx + dx * k, y = sy + dy * k;
    if (y >= 0 && y < grid.length && x >= 0 && x < grid[0].length && road(grid[y][x])) return { x, y };
  }
  return { x: sx, y: sy };
}

/**
 * 扫描每条内部 tile 边界，找「两侧皆为道路」的连续段 → 每段一个 portal pair。纯函数。
 * a→b 为 aDir 方向（垂直边界 E，水平边界 S）。aLocal/bLocal 为各 tile 的本地落点格（道路上、贴边界一格内）。
 * @returns {Array<{aRow,aCol,bRow,bCol,aDir,bDir,aSide,bSide,aLocal:{x,y},bLocal:{x,y},world:{x,y},width:number}>}
 */
export function portalsFromRoadCrossings(grid, n, blk, opts = {}) {
  const road = opts.isRoad || isRoadTile;
  const out = [];

  const pushPortal = (p) => out.push({ ...p, aSide: DIR2SIDE[p.aDir], bSide: DIR2SIDE[OPP[p.aDir]], bDir: OPP[p.aDir] });

  // —— 垂直边界：左 tile (tr,c) | 右 tile (tr,c+1)。逐 tile 行扫描，使每段落在单一 tile 行内（落点行号一致）。——
  for (let c = 0; c < n - 1; c++) {
    const xL = (c + 1) * blk - 1, xR = (c + 1) * blk;
    for (let tr = 0; tr < n; tr++) {
      const y0 = tr * blk, y1 = tr * blk + blk - 1;
      let s = -1;
      for (let y = y0; y <= y1 + 1; y++) {
        const cross = y <= y1 && road(grid[y][xL]) && road(grid[y][xR]);
        if (cross && s < 0) s = y;
        if ((!cross || y > y1) && s >= 0) {
          const yEnd = y - 1, ymid = (s + yEnd) >> 1, width = yEnd - s + 1;
          const a = nearestRoadInward(grid, xL, ymid, -1, 0, road);
          const b = nearestRoadInward(grid, xR, ymid, +1, 0, road);
          pushPortal({
            aRow: tr, aCol: c, bRow: tr, bCol: c + 1, aDir: "E",
            aLocal: { x: a.x - c * blk, y: ymid - y0 }, bLocal: { x: b.x - (c + 1) * blk, y: ymid - y0 },
            world: { x: xR, y: ymid }, width,
          });
          s = -1;
        }
      }
    }
  }

  // —— 水平边界：上 tile (r,tc) | 下 tile (r+1,tc)。——
  for (let r = 0; r < n - 1; r++) {
    const yT = (r + 1) * blk - 1, yB = (r + 1) * blk;
    for (let tc = 0; tc < n; tc++) {
      const x0 = tc * blk, x1 = tc * blk + blk - 1;
      let s = -1;
      for (let x = x0; x <= x1 + 1; x++) {
        const cross = x <= x1 && road(grid[yT][x]) && road(grid[yB][x]);
        if (cross && s < 0) s = x;
        if ((!cross || x > x1) && s >= 0) {
          const xEnd = x - 1, xmid = (s + xEnd) >> 1, width = xEnd - s + 1;
          const a = nearestRoadInward(grid, xmid, yT, 0, -1, road);
          const b = nearestRoadInward(grid, xmid, yB, 0, +1, road);
          pushPortal({
            aRow: r, aCol: tc, bRow: r + 1, bCol: tc, aDir: "S",
            aLocal: { x: xmid - x0, y: a.y - r * blk }, bLocal: { x: xmid - x0, y: b.y - (r + 1) * blk },
            world: { x: xmid, y: yB }, width,
          });
          s = -1;
        }
      }
    }
  }
  return out;
}

/**
 * 由 portal 列表构造 tile 旅行图，BFS 判连通（针对「有内容/需可达」的 tile 集）。纯函数。
 * @param {Array} portals portalsFromRoadCrossings 产物
 * @param {{requiredTiles?:string[]}} opts requiredTiles: ["r,c", ...] 必须互相可达的 tile
 */
export function tileTravelConnectivity(portals, opts = {}) {
  const key = (r, c) => `${r},${c}`;
  const adj = new Map();
  const add = (a, b) => { if (!adj.has(a)) adj.set(a, new Set()); adj.get(a).add(b); };
  for (const p of portals) {
    const a = key(p.aRow, p.aCol), b = key(p.bRow, p.bCol);
    add(a, b); add(b, a);
  }
  const required = opts.requiredTiles && opts.requiredTiles.length ? opts.requiredTiles : [...adj.keys()];
  const seen = new Set();
  const start = required[0];
  if (start) {
    const q = [start]; seen.add(start);
    while (q.length) { const k = q.shift(); for (const nk of (adj.get(k) || [])) if (!seen.has(nk)) { seen.add(nk); q.push(nk); } }
  }
  const unreachable = required.filter((k) => !seen.has(k));
  return { allReachable: unreachable.length === 0, unreachable, reachable: seen, edgeCount: portals.length, nodeCount: adj.size };
}

/** 由世界网格的可走集做整图 flood（用于「切片后碰撞连续 / 全局可走连通」校验）。 */
export function walkableComponents(grid, opts = {}) {
  const walk = opts.isWalkable || ((v) => WALKABLE.has(v));
  const H = grid.length, W = grid[0].length;
  const comp = Array.from({ length: H }, () => new Array(W).fill(-1));
  let count = 0, largest = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (comp[y][x] >= 0 || !walk(grid[y][x])) continue;
    const id = count++; let size = 0;
    const q = [[x, y]]; comp[y][x] = id;
    while (q.length) {
      const [cx, cy] = q.pop(); size++;
      for (const [nx, ny] of [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]]) {
        if (nx >= 0 && ny >= 0 && nx < W && ny < H && comp[ny][nx] < 0 && walk(grid[ny][nx])) { comp[ny][nx] = id; q.push([nx, ny]); }
      }
    }
    if (size > largest) largest = size;
  }
  return { count, largest, comp };
}

/**
 * 封堵「孤立的纯自然可走兜」：被林/水/墙完全围住、与主可走区不连通、且仅由草地/花圃构成的小块，
 * 改成 T.TREE（阻挡）→ 整图可走收敛为单一连通块，杜绝落点被困。纯函数（原地改 grid），确定性。
 * 仅封"纯自然"块（不含路/桥/地板/摊位）→ 绝不误封建筑内饰或道路网（door 连通的室内属主块，不受影响）。
 * @returns {{ sealed:number, before:number, after:number }}
 */
export function sealIsolatedNaturalPockets(grid, opts = {}) {
  const { comp, count } = walkableComponents(grid, opts);
  if (count <= 1) return { sealed: 0, before: count, after: count };
  const H = grid.length, W = grid[0].length;
  const sizes = new Map();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const id = comp[y][x]; if (id >= 0) sizes.set(id, (sizes.get(id) || 0) + 1); }
  let mainId = -1, mx = -1;
  for (const [id, s] of sizes) if (s > mx || (s === mx && id < mainId)) { mx = s; mainId = id; }
  const NATURAL = new Set([T.GRASS, T.FLOWER]);
  const cellsByComp = new Map();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const id = comp[y][x];
    if (id < 0 || id === mainId) continue;
    if (!cellsByComp.has(id)) cellsByComp.set(id, []);
    cellsByComp.get(id).push([x, y]);
  }
  let sealed = 0;
  for (const cells of cellsByComp.values()) {
    if (!cells.every(([x, y]) => NATURAL.has(grid[y][x]))) continue; // 含路/地板/室内 → 不封
    for (const [x, y] of cells) { grid[y][x] = T.TREE; sealed++; }
  }
  const after = walkableComponents(grid, opts).count;
  return { sealed, before: count, after };
}

/**
 * 把「含结构（建筑/道路/摊位）却与主可走区不连通」的孤块，沿最短路径碰穿一条窄路接回主网。
 * 与 sealIsolatedNaturalPockets 配合：先封纯自然兜（无需修路），再连结构兜（保证建筑入口可达）→ 整图单连通。
 * 纯函数（原地改 grid），确定性（固定邻序 + 扫描序 + BFS）。
 * @returns {{ connected:number, before:number, after:number }}
 */
export function connectStrandedComponents(grid, opts = {}) {
  const walk = opts.isWalkable || ((v) => WALKABLE.has(v));
  const H = grid.length, W = grid[0].length, key = (x, y) => y * W + x;
  const before = walkableComponents(grid, opts).count;
  let connected = 0, guard = 0;
  while (guard++ < 40) {
    const cc = walkableComponents(grid, opts);
    if (cc.count <= 1) break;
    const comp = cc.comp;
    const sizes = new Map();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const id = comp[y][x]; if (id >= 0) sizes.set(id, (sizes.get(id) || 0) + 1); }
    let mainId = -1, mx = -1;
    for (const [id, s] of sizes) if (s > mx || (s === mx && id < mainId)) { mx = s; mainId = id; }
    let seed = null;
    for (let y = 0; y < H && !seed; y++) for (let x = 0; x < W; x++) { const id = comp[y][x]; if (id >= 0 && id !== mainId) { seed = [x, y]; break; } }
    if (!seed) break;
    // BFS over ALL cells from seed → nearest main-component walkable cell（最短碰穿路径）。
    const prev = new Map(); prev.set(key(seed[0], seed[1]), -1);
    const q = [seed]; let qi = 0, target = null;
    while (qi < q.length) {
      const [x, y] = q[qi++];
      if (comp[y][x] === mainId) { target = [x, y]; break; }
      for (const [nx, ny] of [[x, y - 1], [x + 1, y], [x, y + 1], [x - 1, y]]) {
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const k = key(nx, ny); if (prev.has(k)) continue; prev.set(k, key(x, y)); q.push([nx, ny]);
      }
    }
    if (!target) break;
    // 沿路径碰穿一条窄路（half=1）；仅把阻挡格转 ROAD/BRIDGE，不动既有可走格。
    let ck = key(target[0], target[1]);
    while (ck !== -1 && ck !== undefined) {
      const x = ck % W, y = (ck - x) / W;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        if (!walk(grid[yy][xx])) { grid[yy][xx] = grid[yy][xx] === T.WATER ? T.BRIDGE : T.ROAD; connected++; }
      }
      ck = prev.get(ck);
    }
  }
  return { connected, before, after: walkableComponents(grid, opts).count };
}

export { TILE, DIR2SIDE, OPP };
