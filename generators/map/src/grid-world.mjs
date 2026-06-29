// generators/map/src/grid-world.mjs
// 标准化「九宫格世界」管线 —— 纯确定性层（无 sharp / 无 IO，可被根测试 import）。
//
// 管线（结构优先 / 所见即所走）：
//   1. AI 设计：把 N×N 网格逐格填满 + 声明 connects（全连通）。见 prompts/grid-design.md / 工作流 grid-world-design。
//   2. buildGridLayout(design)  → typed 网格(grid) + 碰撞(collision) + 传送口(portals) + 连通性(connectivity)。【本文件】
//   3. 渲染/出皮（grid-world-cli.mjs，用 sharp）：色块草图，或 img2img 照草图上皮。
// 红线：LLM 只产「摆哪+连通」的创意数据；网格/碰撞/传送口由本纯函数确定性导出（同 design → 同字节）。

export const T = { GRASS:0, WALL:1, WATER:2, TREE:3, ROAD:4, BRIDGE:5, FLOOR:6, ROCK:7, FLOWER:8 };
/** 渲染用共享调色板（块间同色连续）。 */
export const PALETTE = { 0:[110,158,92], 1:[120,86,64], 2:[74,128,186], 3:[42,104,58], 4:[196,176,132], 5:[150,112,74], 6:[208,190,150], 7:[152,150,148], 8:[212,118,156] };
/** 可走类型：草/路/桥/室内地板/花圃；墙/水/树/石 阻挡。 */
export const WALKABLE = new Set([T.GRASS, T.ROAD, T.BRIDGE, T.FLOOR, T.FLOWER]);
/** 设计层允许的格类型。 */
export const KINDS = ["courtyard_building","water_feature","bamboo_grove","flower_garden","rockery_hill","plaza_pavilion","orchard","path_garden"];

const DIR = { N:[0,-1], S:[0,1], W:[-1,0], E:[1,0] };
// 坐标种子伪随机（无 Math.random/挂钟 → 同坐标恒定 → buildGridLayout 字节稳定）。
const rnd = (x, y, s) => { let h = (x*73856093) ^ (y*19349663) ^ (s*83492791); h = Math.imul(h ^ (h >>> 13), 0x5bd1e995); return ((h ^ (h >>> 15)) >>> 0) / 4294967296; };

/** 由 typed 网格导出碰撞（0 可走 / 1 阻挡）。 */
export function deriveCollision(grid) {
  return grid.map((row) => row.map((v) => (WALKABLE.has(v) ? 0 : 1)));
}
export function blockedRatio(collision) {
  let b = 0, t = 0;
  for (const r of collision) for (const v of r) { t++; if (v) b++; }
  return t ? b / t : 0;
}

/**
 * 传送口图连通性（这才是"可传送多图"的正确判据）：
 * 节点 = 各格；边 = 相邻两格【双方都声明】对方方向（如 A.E 且 B.W）。BFS → 是否每格可达。
 * （像素层的草地到处相连会让"块可达"恒真而失真；真正决定"去不去得了"的是传送口图。）
 */
export function checkConnectivity(cells, n) {
  const key = (r, c) => `${r},${c}`;
  const byPos = new Map(cells.map((c) => [key(c.row, c.col), c]));
  const ADJ = { N:[-1,0,"S"], S:[1,0,"N"], W:[0,-1,"E"], E:[0,1,"W"] };
  const neighborsOf = (c) => (c.connects || []).map((d) => ADJ[d]).filter(Boolean)
    .map(([dr, dc, opp]) => ({ nb: byPos.get(key(c.row+dr, c.col+dc)), opp }))
    .filter(({ nb, opp }) => nb && (nb.connects || []).includes(opp))
    .map(({ nb }) => key(nb.row, nb.col));
  const nodes = cells.map((c) => key(c.row, c.col));
  const adj = new Map(cells.map((c) => [key(c.row, c.col), neighborsOf(c)]));
  const seen = new Set();
  if (nodes.length) {
    const q = [nodes[0]]; seen.add(nodes[0]);
    while (q.length) { const k = q.shift(); for (const nk of (adj.get(k) || [])) if (!seen.has(nk)) { seen.add(nk); q.push(nk); } }
  }
  let edgeCount = 0; for (const v of adj.values()) edgeCount += v.length; edgeCount = edgeCount / 2;
  const unreachable = nodes.filter((k) => !seen.has(k));
  return { allReachable: nodes.length > 0 && unreachable.length === 0, unreachable, edgeCount, nodeCount: nodes.length, n };
}

/**
 * design → typed 网格 + 碰撞 + 传送口 + 连通性。纯确定性。
 * @param {{worldName?:string, cells:Array<{row:number,col:number,area?:string,kind:string,connects?:string[]}>}} design
 * @param {{n?:number, blk?:number}} [opts]
 */
export function buildGridLayout(design, opts = {}) {
  const n = opts.n || 3, blk = opts.blk || 64, big = n * blk, HALF = blk >> 1;
  const g = Array.from({ length: big }, () => new Array(big).fill(T.GRASS));
  const inb = (x, y) => x >= 0 && y >= 0 && x < big && y < big;
  const Sset = (x, y, v) => { if (inb(x, y)) g[y][x] = v; };
  const edgeMid = (ox, oy, d) => d === "N" ? [ox+HALF, oy] : d === "S" ? [ox+HALF, oy+blk-1] : d === "W" ? [ox, oy+HALF] : [ox+blk-1, oy+HALF];
  const layRoad = (x, y) => { if (!inb(x, y)) return; g[y][x] = g[y][x] === T.WATER ? T.BRIDGE : T.ROAD; };
  function corridor(x0, y0, x1, y1, half) {
    half = half == null ? 2 : half;
    const stamp = (cx, cy) => { for (let dy=-half; dy<=half; dy++) for (let dx=-half; dx<=half; dx++) layRoad(cx+dx, cy+dy); };
    let x = x0, y = y0;
    while (x !== x1) { stamp(x, y); x += Math.sign(x1 - x); }
    while (y !== y1) { stamp(x, y); y += Math.sign(y1 - y); }
    stamp(x1, y1);
  }
  function renderCell(cell) {
    const ox = cell.col * blk, oy = cell.row * blk, hx = ox + HALF, hy = oy + HALF;
    const K = cell.kind, conn = (cell.connects || []).filter((d) => DIR[d]);
    const fill = (pred, v) => { for (let ly=0; ly<blk; ly++) for (let lx=0; lx<blk; lx++) { const x=ox+lx, y=oy+ly; if (pred(lx, ly, x, y)) Sset(x, y, v); } };
    const spokes = (half) => { for (const d of conn) { const [ex, ey] = edgeMid(ox, oy, d); corridor(ex, ey, hx, hy, half); } };
    if (K === "courtyard_building") {
      const m = 5;
      for (let ly=m; ly<blk-m; ly++) for (let lx=m; lx<blk-m; lx++) Sset(ox+lx, oy+ly, (lx===m||lx===blk-m-1||ly===m||ly===blk-m-1) ? T.WALL : T.FLOOR);
      for (let k=0; k<5; k++) Sset(ox+m+4+((rnd(ox,oy,k)*(blk-2*m-8))|0), oy+m+4+((rnd(oy,ox,k)*(blk-2*m-8))|0), T.WALL);
      for (const d of conn) { const [ex,ey]=edgeMid(ox,oy,d); const [dx,dy]=DIR[d]; corridor(ex, ey, ex-dx*9, ey-dy*9, 1); }
    } else if (K === "water_feature") {
      const r = blk * 0.42;
      fill((lx,ly) => { const dx=(lx-HALF)/r, dy=(ly-HALF)/(r*0.86); return dx*dx+dy*dy<=1; }, T.WATER);
      for (let ly=HALF-2; ly<=HALF+2; ly++) for (let lx=HALF-2; lx<=HALF+2; lx++) Sset(ox+lx, oy+ly, T.FLOOR);
      spokes(1);
    } else if (K === "bamboo_grove") {
      fill((lx,ly,x,y) => rnd(x,y,1) < 0.55 && (Math.abs(lx-HALF)>6 || Math.abs(ly-HALF)>6), T.TREE);
      spokes(2); Sset(hx, hy, T.ROAD);
    } else if (K === "flower_garden") {
      fill((lx,ly,x,y) => rnd(x,y,2) < 0.5, T.FLOWER);
      for (let k=0; k<5; k++) Sset(ox+8+((rnd(ox,oy,k)*48)|0), oy+8+((rnd(oy,ox,k+9)*48)|0), T.ROCK);
      spokes(2);
    } else if (K === "rockery_hill") {
      fill((lx,ly,x,y) => rnd(x,y,3) < 0.4 && (Math.abs(lx-HALF)>4 || Math.abs(ly-HALF)>4), T.ROCK);
      spokes(2);
    } else if (K === "plaza_pavilion") {
      fill((lx,ly) => Math.abs(lx-HALF)<24 && Math.abs(ly-HALF)<24, T.FLOOR);
      for (let ly=HALF-5; ly<=HALF+5; ly++) for (let lx=HALF-5; lx<=HALF+5; lx++) Sset(ox+lx, oy+ly, (lx===HALF-5||lx===HALF+5||ly===HALF-5||ly===HALF+5) ? T.WALL : T.FLOOR);
      spokes(3);
    } else if (K === "orchard") {
      fill((lx,ly) => (lx%8===4) && (ly%8===4), T.TREE);
      spokes(2);
    } else { // path_garden / 兜底
      fill((lx,ly,x,y) => rnd(x,y,4) < 0.2 && (Math.abs(lx-HALF)>5 || Math.abs(ly-HALF)>5), T.TREE);
      spokes(3); Sset(hx, hy, T.ROAD);
    }
  }
  const cells = (design.cells || []).filter((c) => c && c.row != null && c.col != null);
  for (const c of cells) renderCell(c);
  const pset = new Map();
  for (const c of cells) for (const d of (c.connects || [])) { if (!DIR[d]) continue; const [x, y] = edgeMid(c.col*blk, c.row*blk, d); pset.set(`${x},${y}`, { x, y }); }
  const portals = [...pset.values()];
  const collision = deriveCollision(g);
  const connectivity = checkConnectivity(cells, n);
  return { worldName: design.worldName || "", n, blk, gridW: big, gridH: big, grid: g, cells, portals, collision, blockedRatio: blockedRatio(collision), connectivity };
}
