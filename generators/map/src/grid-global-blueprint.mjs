// generators/map/src/grid-global-blueprint.mjs
// WX-GEN-REQ-012 — 全局世界 Blueprint（连续坐标，先于切块）。纯确定性，无 sharp / 无 IO / 无 Math.random / 无 Date。
//
// 思路（去棋盘化 / 结构优先 / 所见即所走）：
//   1. 在完整世界坐标 (worldW=worldH=n*blk) 里放置 POI（偏心、跨 tile、不知 3×3 边界存在）。
//   2. POI 图 → 最小生成树(Prim) 保连通 + 少量额外边成环；边分级 main/secondary/footpath。
//   3. 每条边按 Catmull-Rom 样条（带垂向抖动）成弯路 → 沿样条厚度盘栈刷 ROAD（过水自动 BRIDGE）。
//      ⇒ 道路弯曲、偏心、不沿 tile 边界、不每格十字。core POI 处刷不规则 FLOOR 广场。
//   4. 建筑沿 POI 落子（避开道路带、单栋不跨 tile），门朝最近道路；最后刻路保证穿行不被堵。
//   5. 切片 + 由「道路穿越边界」派生 portal（grid-slice），整图可走连通校验。
//
// 红线：LLM/图像永不写权威态（本层是确定性纯函数；design 只给 worldName/kinds 创意层）；同 seed → 同字节。

import { T, WALKABLE, rnd } from "./grid-content.mjs";
import { portalsFromRoadCrossings, tileTravelConnectivity, walkableComponents, sealIsolatedNaturalPockets, connectStrandedComponents, isRoadTile } from "./grid-slice.mjs";
import { paintTerrain, clearAroundRoads, paintGardenGround } from "./grid-terrain.mjs";
import { layClusters } from "./grid-clusters.mjs";
import { detectBridges } from "./grid-bridges.mjs";

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const dist2 = (ax, ay, bx, by) => (ax - bx) * (ax - bx) + (ay - by) * (ay - by);

// 道路分级 → 半径（盘刷半径，单位格；与 SCALE 人物宽匹配：主路略宽，次路/小径基本同宽——
// 差距收窄到 3/2/2（此前 3/2/1）：小径过窄时给出图 AI 的视觉信号太弱，容易被误画/断续；
// 仍保留主路更宽的层级感，只是不再窄到近乎单格宽）。
const ROAD_HALF = { main: 3, secondary: 2, footpath: 2 };

// —— POI：偏心、跨 tile 抖动晶格采样 + 最小间距贪心选取。specs[i]={kind,theme?,area?}，spec[0]→core。——
function placePOIs(specs, n, blk, seed) {
  const world = n * blk, margin = Math.max(8, blk >> 3);
  const step = Math.max(8, Math.floor(blk * 0.5));
  const cands = [];
  for (let gy = margin; gy <= world - margin; gy += step) {
    for (let gx = margin; gx <= world - margin; gx += step) {
      const jx = Math.floor((rnd(gx, gy, seed + 1) - 0.5) * step * 0.85);
      const jy = Math.floor((rnd(gy, gx, seed + 2) - 0.5) * step * 0.85);
      const x = clamp(gx + jx, margin, world - margin), y = clamp(gy + jy, margin, world - margin);
      cands.push({ x, y, key: rnd(x * 2 + 1, y * 2 + 3, seed + 7) });
    }
  }
  cands.sort((a, b) => (a.key - b.key) || (a.y - b.y) || (a.x - b.x));
  const want = specs.length;
  const specAt = (i) => specs[i % specs.length] || {};
  for (let relax = 0; relax < 4; relax++) {
    const minD = blk * (0.55 - relax * 0.12);
    const chosen = [];
    for (const cnd of cands) {
      if (chosen.length >= want) break;
      if (chosen.every((p) => dist2(p.x, p.y, cnd.x, cnd.y) >= minD * minD)) chosen.push(cnd);
    }
    if (chosen.length >= want) {
      // core(优先级最高) = 离世界正中心最远者中较居中的一个 → 偏心但不贴边；其余按选取序。
      const cx = world / 2, cy = world / 2;
      chosen.sort((a, b) => (rnd(a.x + 5, a.y + 9, seed + 11) - rnd(b.x + 5, b.y + 9, seed + 11)));
      // 选一个"偏心核心"：距中心 0.18~0.34*world 的点优先做 core（避免正中心 → 破"湖/广场永远在正中"）。
      let coreIdx = 0, best = -1;
      chosen.forEach((p, i) => {
        const d = Math.sqrt(dist2(p.x, p.y, cx, cy)) / world;
        const score = (d >= 0.16 && d <= 0.36) ? 1 - Math.abs(d - 0.26) : -d;
        if (score > best) { best = score; coreIdx = i; }
      });
      const ordered = [chosen[coreIdx], ...chosen.filter((_, i) => i !== coreIdx)];
      return ordered.slice(0, want).map((p, i) => ({
        id: `poi${i}`, x: p.x, y: p.y, kind: specAt(i).kind, theme: specAt(i).theme, area: specAt(i).area,
        priority: i === 0 ? 3 : i < Math.ceil(want / 3) ? 2 : 1, // core / hub / leaf
      }));
    }
  }
  // 兜底：均匀网格（极端情形）。
  const out = [];
  const g = Math.ceil(Math.sqrt(want));
  for (let i = 0; i < want; i++) {
    const gx = i % g, gy = Math.floor(i / g);
    out.push({ id: `poi${i}`, x: clamp(margin + Math.floor(((gx + 0.5) / g) * (world - 2 * margin)), margin, world - margin),
      y: clamp(margin + Math.floor(((gy + 0.5) / g) * (world - 2 * margin)), margin, world - margin),
      kind: specAt(i).kind, theme: specAt(i).theme, area: specAt(i).area, priority: i === 0 ? 3 : i < Math.ceil(want / 3) ? 2 : 1 });
  }
  return out;
}

// —— 道路图：Prim MST + 少量环，边分级 ——
function buildRoadGraph(pois, seed, loopBudget = 2) {
  const N = pois.length;
  if (N <= 1) return { edges: [] };
  const w = (i, j) => Math.sqrt(dist2(pois[i].x, pois[i].y, pois[j].x, pois[j].y));
  // Prim
  const inTree = new Array(N).fill(false);
  const treeEdges = [];
  inTree[0] = true;
  for (let added = 1; added < N; added++) {
    let bi = -1, bj = -1, bw = Infinity;
    for (let i = 0; i < N; i++) if (inTree[i]) for (let j = 0; j < N; j++) if (!inTree[j]) {
      const ww = w(i, j);
      if (ww < bw - 1e-9 || (Math.abs(ww - bw) < 1e-9 && (bi < 0 || j < bj))) { bw = ww; bi = i; bj = j; }
    }
    if (bj < 0) break;
    inTree[bj] = true;
    treeEdges.push({ a: bi, b: bj, w: bw });
  }
  // 候选环边：所有非树边按权升序，挑 loopBudget 条「够长」且不重复的。
  const treeKey = new Set(treeEdges.map((e) => `${Math.min(e.a, e.b)},${Math.max(e.a, e.b)}`));
  const extra = [];
  for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) {
    const k = `${i},${j}`;
    if (treeKey.has(k)) continue;
    extra.push({ a: i, b: j, w: w(i, j) });
  }
  extra.sort((e1, e2) => (e1.w - e2.w) || (e1.a - e2.a) || (e1.b - e2.b));
  const meanW = treeEdges.reduce((s, e) => s + e.w, 0) / Math.max(1, treeEdges.length);
  const loops = [];
  for (const e of extra) {
    if (loops.length >= loopBudget) break;
    if (e.w >= meanW * 0.8 && e.w <= meanW * 2.2) loops.push(e);
  }
  const all = [...treeEdges.map((e) => ({ ...e, loop: false })), ...loops.map((e) => ({ ...e, loop: true }))];

  // 分级：接 core(优先级3) → main(主路)；环边 → secondary(支路/连通街)；通向 leaf → footpath(小径)；其余 secondary。
  const classify = (e) => {
    const pa = pois[e.a].priority, pb = pois[e.b].priority;
    if (pa === 3 || pb === 3) return "main";
    if (e.loop) return "secondary";
    if (Math.min(pa, pb) === 1) return "footpath";
    return "secondary";
  };
  return { edges: all.map((e) => ({ a: e.a, b: e.b, cls: classify(e), loop: e.loop, w: e.w })) };
}

// —— Catmull-Rom 样条采样（穿过给定控制点；端点用幻象复制 → 起止精确）——
function catmullRomPath(ctrl, samplesPerSeg = 16) {
  const pts = [ctrl[0], ...ctrl, ctrl[ctrl.length - 1]];
  const out = [];
  for (let i = 1; i < pts.length - 2; i++) {
    const p0 = pts[i - 1], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2];
    for (let s = 0; s < samplesPerSeg; s++) {
      const t = s / samplesPerSeg, t2 = t * t, t3 = t2 * t;
      const x = 0.5 * ((2 * p1.x) + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
      const y = 0.5 * ((2 * p1.y) + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);
      out.push({ x, y });
    }
  }
  out.push({ x: ctrl[ctrl.length - 1].x, y: ctrl[ctrl.length - 1].y });
  return out;
}

// 一条弯路的中心线（世界格坐标采样点序列）。
function routeEdge(ax, ay, bx, by, blk, seed, salt) {
  const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
  const px = -dy / len, py = dx / len; // 垂向单位
  const amp = Math.min(len * 0.26, blk * 0.55);
  const j1 = (rnd(ax + 1, by + 2, seed + salt) - 0.5) * 2 * amp;
  const j2 = (rnd(bx + 3, ay + 4, seed + salt + 17) - 0.5) * 2 * amp;
  const c1 = { x: ax + dx / 3 + px * j1, y: ay + dy / 3 + py * j1 };
  const c2 = { x: ax + 2 * dx / 3 + px * j2, y: ay + 2 * dy / 3 + py * j2 };
  return catmullRomPath([{ x: ax, y: ay }, c1, c2, { x: bx, y: by }], Math.max(10, Math.floor(len / 2)));
}

/**
 * 全局 Blueprint 主入口。纯确定性。
 * @param {{worldName?:string, kinds?:string[], paletteHint?:string, originalPrompt?:string, seed?:number}} design 创意层
 * @param {{n?:number, blk?:number, seed?:number, loopBudget?:number, poiCount?:number}} [opts]
 */
export function buildGlobalWorldBlueprint(design = {}, opts = {}) {
  const n = opts.n || 3, blk = opts.blk || 64, world = n * blk;
  const seed = (opts.seed ?? design.seed ?? 0) | 0;
  const loopBudget = opts.loopBudget ?? 2;
  // 大宅/填空开关（design 或 opts 给定）：mansion=大院落；gardenFill=园林地被加密；keepClear=地形避 POI 半径。
  const mansion = opts.mansion ?? design.mansion ?? false;
  const gardenFill = opts.gardenFill ?? design.gardenFill ?? false;
  const keepClear = opts.keepClear ?? design.keepClear ?? (mansion ? 4 : 7);

  // kinds/areas/themes：创意层给定（design.kinds/areas/themes 平行数组，spec[0]→core），或从 prompt 派生（兜底池）。
  const kinds = (design.kinds && design.kinds.length ? design.kinds : deriveKinds(design.originalPrompt || design.paletteHint || "")).slice();
  const areas = design.areas || [], themes = design.themes || [];
  const poiCount = clamp(opts.poiCount ?? Math.max(6, Math.min(12, kinds.length)), 3, 12);
  while (kinds.length < poiCount) kinds.push(kinds[kinds.length % Math.max(1, kinds.length)] || "village");
  const specs = kinds.map((k, i) => ({ kind: k, theme: themes[i], area: areas[i] }));

  const grid = Array.from({ length: world }, () => new Array(world).fill(T.GRASS));
  const inb = (x, y) => x >= 0 && y >= 0 && x < world && y < world;
  const layRoad = (x, y) => { if (inb(x, y)) grid[y][x] = grid[y][x] === T.WATER ? T.BRIDGE : T.ROAD; };
  const setIf = (x, y, v) => { if (inb(x, y)) grid[y][x] = v; };

  const pois = placePOIs(specs, n, blk, seed).slice(0, poiCount);
  // 保证每个 tile 至少一个 POI → MST 必跨每条必要边界 → 每张图可达、无空岛、内容铺满（仍偏心/不规则）。
  const haveTile = new Set(pois.map((p) => `${Math.floor(p.y / blk)},${Math.floor(p.x / blk)}`));
  const FILLER = ["garden", "village", "residential", "garden"];
  let fillIdx = pois.length;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    const key = `${r},${c}`;
    if (haveTile.has(key)) continue;
    const jx = Math.floor(rnd(r * 7 + 1, c * 13 + 2, seed + 101) * (blk * 0.5)) + (blk >> 2);
    const jy = Math.floor(rnd(c * 7 + 3, r * 13 + 4, seed + 102) * (blk * 0.5)) + (blk >> 2);
    const x = clamp(c * blk + jx, c * blk + 6, c * blk + blk - 6), y = clamp(r * blk + jy, r * blk + 6, r * blk + blk - 6);
    pois.push({ id: `poi${fillIdx++}`, x, y, kind: FILLER[(r * n + c) % FILLER.length], priority: 1 });
    haveTile.add(key);
  }
  const { edges } = buildRoadGraph(pois, seed, loopBudget);

  // 道路中心线（先收集，后刷；建筑据此避让）。
  const roadCenters = []; // {pts, half, cls}
  edges.forEach((e, i) => {
    const A = pois[e.a], B = pois[e.b];
    const pts = routeEdge(A.x, A.y, B.x, B.y, blk, seed, 31 + i * 13);
    roadCenters.push({ pts, half: ROAD_HALF[e.cls] || 2, cls: e.cls, a: e.a, b: e.b });
  });

  // 道路覆盖掩码（含半径外扩 1，供建筑避让；不直接刷网格）。
  const roadMask = new Set();
  for (const rc of roadCenters) {
    const r = rc.half + 1;
    for (const p of rc.pts) {
      const cx = Math.round(p.x), cy = Math.round(p.y);
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > r * r) continue;
        const x = cx + dx, y = cy + dy; if (inb(x, y)) roadMask.add(y * world + x);
      }
    }
  }

  // —— ① 全局地形 mask（河/湖/林/花田，跨 tile、不规则；只覆盖草地、避开 POI 邻域）。在刷路前。——
  const terrain = paintTerrain(grid, { n, blk, seed, pois, design, keepClear });

  // —— ② 广场：core POI 处不规则 FLOOR 开放空间（偏心，非加宽十字）——
  const core = pois[0];
  const plazaR = Math.max(5, blk >> 3);
  for (let dy = -plazaR - 2; dy <= plazaR + 2; dy++) for (let dx = -plazaR - 2; dx <= plazaR + 2; dx++) {
    const x = core.x + dx, y = core.y + dy; if (!inb(x, y)) continue;
    const wobble = (rnd(x, y, seed + 71) - 0.5) * 3;
    if (Math.sqrt(dx * dx + dy * dy) <= plazaR + wobble) setIf(x, y, T.FLOOR);
  }

  // —— ③ 建筑聚落：沿道路/水岸 frontage 成簇（复用 grid-rich scale/内饰），避道路带 + 地形 + 不跨 tile。——
  const tiles = Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => ({ row: r, col: c, area: "", kind: "wilderness", connects: [], items: [], anchors: [] })));
  // tile 语义命名：主 POI（idx<poiCount）优先；filler 仅在 tile 尚未命名时补。
  pois.forEach((poi, idx) => {
    const tr = Math.floor(poi.y / blk), tc = Math.floor(poi.x / blk), tile = tiles[tr][tc];
    if (idx < poiCount || !tile.area) { tile.kind = poi.kind; tile.area = poi.area || areaName(design, poi, idx); }
  });
  const clusters = layClusters(grid, { n, blk, seed, pois, roadMask, blocked: terrain.blocked, mansion });
  for (const [key, cell] of Object.entries(clusters.byTile)) {
    const [r, c] = key.split(",").map(Number);
    tiles[r][c].items.push(...cell.items);
    tiles[r][c].anchors.push(...cell.anchors);
  }
  const buildings = clusters.buildings;
  // 兜底：clusters 未覆盖的 tile 补一个地标锚点（仍有内容、不空岛；仅元数据，不阻塞）。
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    const tile = tiles[r][c];
    if (tile.items.length) continue;
    const lx = (blk >> 1) - 1, ly = (blk >> 1) - 1;
    tile.items.push({ kind: "landmark", x: lx, y: ly, w: 3, h: 3, tile: T.LANDMARK });
    tile.anchors.push({ id: `fill-${r}-${c}`, type: "inspect", x: lx + 1, y: ly + 3 });
  }

  // —— ④ 最后刻路（权威覆盖；聚落/地形已避让 → 穿行不被堵）。沿样条厚度盘栈刷（过水自动 BRIDGE）。——
  for (const rc of roadCenters) {
    for (const p of rc.pts) {
      const cx = Math.round(p.x), cy = Math.round(p.y), r = rc.half;
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > r * r) continue;
        layRoad(cx + dx, cy + dy);
      }
    }
  }
  // —— ⑤ 路旁清障：去掉贴路的林/石窄缝（不动水，留桥）→ 保证路网连续可走。——
  clearAroundRoads(grid, roadCenters, { clearance: 2 });
  // —— ⑤.5 园林地被加密（填空）：剩余空草地铺花圃/疏林/假山 → 园子密、不裸。——
  if (gardenFill) paintGardenGround(grid, { n, blk, seed, roadMask });
  // POI 中心保证可走（接入道路网）。
  for (const poi of pois) { if (grid[poi.y][poi.x] !== T.FLOOR) layRoad(poi.x, poi.y); }
  // —— ⑥ 可走区收敛为单一连通块：先封纯自然孤兜（无需修路），再把含建筑的孤兜碰穿接回主网（建筑入口可达）。——
  const sealReport = sealIsolatedNaturalPockets(grid);
  const linkReport = connectStrandedComponents(grid);

  // —— ⑥.5 路/水边界补桥：圆盘刷路在水岸边缘偶尔会留下"道路格与水域格直接相邻、中间没有桥格"的锯齿——
  // 语义控制图上会显示成黄色（路）直接贴着蓝色（水），既不像桥也不像路。ROAD 与 BRIDGE 同属 WALKABLE，
  // 把这类边界 ROAD 格顺带转成 BRIDGE 不影响可走性/连通性，只是让路→桥→水的材质过渡更干净、无缝。
  for (let y = 0; y < world; y++) {
    for (let x = 0; x < world; x++) {
      if (grid[y][x] !== T.ROAD) continue;
      const touchesWater = (x > 0 && grid[y][x - 1] === T.WATER) || (x < world - 1 && grid[y][x + 1] === T.WATER)
        || (y > 0 && grid[y - 1][x] === T.WATER) || (y < world - 1 && grid[y + 1][x] === T.WATER);
      if (touchesWater) grid[y][x] = T.BRIDGE;
    }
  }

  // —— ⑥.6 桥梁物化：把最终 grid 里连续的 BRIDGE 格聚类成一等结构对象（id/中心/朝向/尺寸/所跨水体/
  // 两端接岸）。在所有产桥机制（④ 刷路、⑥ 连通碰穿、⑥.5 边界补桥）之后运行，才能一网打尽。
  // 传入 terrain.water（刷路前的原始水集，此前被丢弃）以区分「真跨水桥」与岸边装饰性桥格。——
  const bridges = detectBridges(grid, { blk, waterSet: terrain.water });

  // —— 切片派生 portal + 连通性 + 评分 ——
  const collision = grid.map((row) => row.map((v) => (WALKABLE.has(v) ? 0 : 1)));
  const portals = portalsFromRoadCrossings(grid, n, blk);
  const contentTiles = [];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (tiles[r][c].items.length) contentTiles.push(`${r},${c}`);
  const travel = tileTravelConnectivity(portals, { requiredTiles: contentTiles });
  const comps = walkableComponents(grid);

  // 由 portal 反填每 tile 的 connects（仅命名/locations 用；mapGraph 由 portal 直接产）。
  for (const p of portals) {
    pushConn(tiles[p.aRow][p.aCol].connects, p.aDir);
    pushConn(tiles[p.bRow][p.bCol].connects, p.bDir);
  }

  return {
    worldName: design.worldName || "全局世界",
    paletteHint: design.paletteHint || "", originalPrompt: design.originalPrompt || "",
    contentLanguage: design.contentLanguage || "zh", seed,
    n, blk, gridW: world, gridH: world, grid, collision,
    pois, roads: roadCenters.map((rc) => ({ a: rc.a, b: rc.b, cls: rc.cls, half: rc.half, points: rc.pts.length })),
    bridges,
    buildings, tiles, portals,
    connectivity: {
      walkableComponents: comps.count, walkableLargestFraction: comps.largest / (world * world),
      tileTravelAllReachable: travel.allReachable, tileTravelUnreachable: travel.unreachable, portalCount: portals.length,
      contentTiles, sealedPockets: sealReport.sealed, linkedCells: linkReport.connected,
    },
  };
}

// —— helpers ——
function pushConn(arr, d) { if (!arr.includes(d)) arr.push(d); }

function deriveKinds(text) {
  const KW = [
    [/市集|集市|market|夜市|御街/, "market"], [/酒楼|酒肆|商铺|商业|commercial|樊楼/, "commercial"],
    [/居民|民居|坊|residential|住|院/, "residential"], [/铁匠|工坊|作坊|workshop|匠/, "workshop"],
    [/码头|港|渡|port|船/, "port"], [/庙|寺|temple|祠|神/, "temple"], [/宫|殿|官署|palace|衙/, "palace"],
    [/园|林|garden|花|池|苑|榭/, "garden"], [/村|village|庄/, "village"],
  ];
  const found = [];
  for (const [re, k] of KW) if (re.test(text)) found.push(k);
  if (!found.includes("market")) found.unshift("market");
  const fill = ["market", "commercial", "residential", "workshop", "garden", "temple", "port", "village", "palace"];
  for (const f of fill) if (!found.includes(f)) found.push(f);
  return found;
}

function areaName(design, poi, idx) {
  if (design.areas && design.areas[idx]) return design.areas[idx];
  const ZH = { market: "市集", commercial: "商街", residential: "居坊", workshop: "工坊", port: "码头", temple: "庙宇", palace: "官署", garden: "园林", village: "村落", wilderness: "野地" };
  return ZH[poi.kind] || poi.kind;
}
