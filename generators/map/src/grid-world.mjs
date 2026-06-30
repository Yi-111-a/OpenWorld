// generators/map/src/grid-world.mjs
// 标准化「九宫格世界」管线 —— 纯确定性层（无 sharp / 无 IO，可被根测试 import）。
//
// 管线（结构优先 / 所见即所走）：
//   1. AI 设计：把 N×N 网格逐格填满 + 声明 connects（全连通）。见 prompts/grid-design.md / 工作流 grid-world-design。
//   2. buildGridLayout(design)  → typed 网格(grid) + 碰撞(collision) + 传送口(portals) + 连通性(connectivity)。【本文件】
//      内容词汇表(T/PALETTE/WALKABLE/KINDS) 与「内容预算 + 摆放」在 grid-content.mjs（WX-GEN-REQ-007/008），此处导入并再导出。
//   3. 渲染/出皮（grid-world-cli.mjs / grid-world-skin.mjs，用 sharp）：色块草图，或 img2img 照草图上皮。
// 红线：LLM 只产「摆哪+连通」的创意数据；网格/碰撞/传送口/内容由纯函数确定性导出（同 design → 同字节）。

import { T, PALETTE, WALKABLE, KINDS, rnd, planCellContent, BACKDROP_VEG } from "./grid-content.mjs";
import { normalizeTileContent, buildTileContentLayout, familyOf, scoreWorldPlayability, buildCompound } from "./grid-rich.mjs";
export { T, PALETTE, WALKABLE, KINDS }; // 向后兼容：既有 cli/skin/test 仍从本文件 import。
export { CONTENT_BUDGETS, planCellContent, validateContentDensity, spokeCells, SOLID_FURNITURE } from "./grid-content.mjs";
// 富集层（WX-GEN-REQ-009/010）再导出，供 cli/bundle/skin/test 使用。
export {
  CONTENT_BUDGETS_V2, KIND_ALIAS, KIND_FAMILY, familyOf, isBuiltUp, resolveBudget,
  INTERIOR_PRESETS, KIND_PRESET_POOL, pickBuildingSize, placeInterior,
  normalizeTileContent, validateContentBudget, completeMissingContentDeterministically,
  buildTileContentLayout, scoreTilePlayability, scoreWorldPlayability,
  SCALE, FURNITURE_FOOTPRINTS, footprintOf, presetPieces, buildingSizeForPreset, validateEntrance, buildCompound,
} from "./grid-rich.mjs";

const DIR = { N: [0, -1], S: [0, 1], W: [-1, 0], E: [1, 0] };
// connects 归一化为方向数组（旧 ["N"] / 富对象 {N:{...}} 皆可）。
const dirsOf = (c) => Array.isArray(c.connects) ? c.connects.filter((d) => DIR[d])
  : (c.connects && typeof c.connects === "object" ? ["N", "S", "E", "W"].filter((d) => c.connects[d]) : []);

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
 */
export function checkConnectivity(cells, n) {
  const key = (r, c) => `${r},${c}`;
  const byPos = new Map(cells.map((c) => [key(c.row, c.col), c]));
  const ADJ = { N: [-1, 0, "S"], S: [1, 0, "N"], W: [0, -1, "E"], E: [0, 1, "W"] };
  const neighborsOf = (c) => (c.connects || []).map((d) => ADJ[d]).filter(Boolean)
    .map(([dr, dc, opp]) => ({ nb: byPos.get(key(c.row + dr, c.col + dc)), opp }))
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
 * design → typed 网格 + 碰撞 + 传送口 + 连通性 + 每格内容计划(plans)。纯确定性。
 * 渲染顺序（关键）：① kind 铺底背景 → ② 摆离散内容(建筑/亭榭/摊位/装饰) → ③ 最后刻主路/传送走廊（路面权威覆盖）。
 * 红线：内容避开传送走廊(grid-content.spokeCells)；步③在内容之后，保证穿行不被堵（所见即所走）。
 * @param {{worldName?:string, cells:Array<{row:number,col:number,area?:string,kind:string,connects?:string[]}>}} design
 * @param {{n?:number, blk?:number}} [opts]
 */
export function buildGridLayout(design, opts = {}) {
  const n = opts.n || 3, blk = opts.blk || 64, big = n * blk, HALF = blk >> 1;
  const rich = !!opts.rich, seed = opts.seed || 0; // rich=富集模式（建筑大/内饰/摊位）；legacy 守既有逐字节测试。
  const g = Array.from({ length: big }, () => new Array(big).fill(T.GRASS));
  const inb = (x, y) => x >= 0 && y >= 0 && x < big && y < big;
  const Sset = (x, y, v) => { if (inb(x, y)) g[y][x] = v; };
  const edgeMid = (ox, oy, d) => d === "N" ? [ox + HALF, oy] : d === "S" ? [ox + HALF, oy + blk - 1] : d === "W" ? [ox, oy + HALF] : [ox + blk - 1, oy + HALF];
  const layRoad = (x, y) => { if (!inb(x, y)) return; g[y][x] = g[y][x] === T.WATER ? T.BRIDGE : T.ROAD; };
  function corridor(x0, y0, x1, y1, half) {
    half = half == null ? 2 : half;
    const stamp = (cx, cy) => { for (let dy = -half; dy <= half; dy++) for (let dx = -half; dx <= half; dx++) layRoad(cx + dx, cy + dy); };
    let x = x0, y = y0;
    while (x !== x1) { stamp(x, y); x += Math.sign(x1 - x); }
    while (y !== y1) { stamp(x, y); y += Math.sign(y1 - y); }
    stamp(x1, y1);
  }

  const plans = [];

  function renderCell(cell) {
    const ox = cell.col * blk, oy = cell.row * blk, hx = ox + HALF, hy = oy + HALF;
    const K = cell.kind, conn = (cell.connects || []).filter((d) => DIR[d]);
    const fill = (pred, v) => { for (let ly = 0; ly < blk; ly++) for (let lx = 0; lx < blk; lx++) { const x = ox + lx, y = oy + ly; if (pred(lx, ly, x, y)) Sset(x, y, v); } };

    // —— ① kind 铺底背景（撑覆盖率，让花木/水景填满，不再是空草地）——
    if (K === "water_feature") {
      const rr = blk * 0.42;
      fill((lx, ly) => { const dx = (lx - HALF) / rr, dy = (ly - HALF) / (rr * 0.86); return dx * dx + dy * dy <= 1; }, T.WATER);
      for (let ly = HALF - 2; ly <= HALF + 2; ly++) for (let lx = HALF - 2; lx <= HALF + 2; lx++) Sset(ox + lx, oy + ly, T.FLOOR); // 中央水榭平台
    } else if (K === "plaza_pavilion") {
      fill((lx, ly) => Math.abs(lx - HALF) < 24 && Math.abs(ly - HALF) < 24, T.FLOOR);
      for (let ly = HALF - 5; ly <= HALF + 5; ly++) for (let lx = HALF - 5; lx <= HALF + 5; lx++) Sset(ox + lx, oy + ly, (lx === HALF - 5 || lx === HALF + 5 || ly === HALF - 5 || ly === HALF + 5) ? T.WALL : T.FLOOR);
    } else if (K === "bamboo_grove") {
      fill((lx, ly, x, y) => rnd(x, y, 1) < 0.55 && (Math.abs(lx - HALF) > 6 || Math.abs(ly - HALF) > 6), T.TREE);
    } else if (K === "flower_garden") {
      fill((lx, ly, x, y) => rnd(x, y, 2) < 0.5, T.FLOWER);
      for (let k = 0; k < 5; k++) Sset(ox + 8 + ((rnd(ox, oy, k) * 48) | 0), oy + 8 + ((rnd(oy, ox, k + 9) * 48) | 0), T.ROCK);
    } else if (K === "rockery_hill") {
      fill((lx, ly, x, y) => rnd(x, y, 3) < 0.4 && (Math.abs(lx - HALF) > 4 || Math.abs(ly - HALF) > 4), T.ROCK);
    } else if (K === "orchard") {
      // 果园：成行果树（留行间步道）+ 稀疏野花，撑覆盖率。
      fill((lx, ly) => (((lx + 2) % 6) < 2) && (((ly + 2) % 6) < 2), T.TREE);
      fill((lx, ly, x, y) => rnd(x, y, 6) < 0.06, T.FLOWER);
    } else if (K === "path_garden") {
      fill((lx, ly, x, y) => rnd(x, y, 4) < 0.2 && (Math.abs(lx - HALF) > 5 || Math.abs(ly - HALF) > 5), T.TREE);
    } else if (K === "courtyard_building") {
      // 院落：石板地坪散铺(可走) + 少量庭院树(点缀)，建筑由 ② 摆放，避免空草地象限。
      fill((lx, ly, x, y) => rnd(x, y, 5) < 0.12, T.FLOOR);
      fill((lx, ly, x, y) => rnd(x, y, 7) < 0.05 && (Math.abs(lx - HALF) > 8 || Math.abs(ly - HALF) > 8), T.TREE);
    }

    // —— ② 摆离散内容（建筑/亭榭/摊位/装饰）——
    const plan = planCellContent(cell, blk);
    plans.push({ row: cell.row, col: cell.col, ...plan });
    for (const it of plan.items) {
      if (it.frame) { // 建筑：墙框 + 室内地板 + 门
        for (let yy = 0; yy < it.h; yy++) for (let xx = 0; xx < it.w; xx++) {
          const border = xx === 0 || yy === 0 || xx === it.w - 1 || yy === it.h - 1;
          Sset(ox + it.x + xx, oy + it.y + yy, border ? T.WALL : T.FLOOR);
        }
        if (it.door) for (let yy = 0; yy < it.door.h; yy++) for (let xx = 0; xx < it.door.w; xx++) Sset(ox + it.door.x + xx, oy + it.door.y + yy, T.FLOOR);
      } else if (it.posts) { // 亭榭：地板平台 + 四角立柱
        for (let yy = 0; yy < it.h; yy++) for (let xx = 0; xx < it.w; xx++) Sset(ox + it.x + xx, oy + it.y + yy, T.FLOOR);
        Sset(ox + it.x, oy + it.y, T.WALL); Sset(ox + it.x + it.w - 1, oy + it.y, T.WALL);
        Sset(ox + it.x, oy + it.y + it.h - 1, T.WALL); Sset(ox + it.x + it.w - 1, oy + it.y + it.h - 1, T.WALL);
      } else { // 摊位(STALL,可走) / 装饰(PROP,阻挡)
        for (let yy = 0; yy < it.h; yy++) for (let xx = 0; xx < it.w; xx++) Sset(ox + it.x + xx, oy + it.y + yy, it.tile);
      }
    }

    // —— ③ 最后刻主路/传送走廊（路面权威覆盖；内容已避开此带）——
    const roadHalf = K === "courtyard_building" ? 1 : K === "water_feature" || K === "bamboo_grove" || K === "rockery_hill" || K === "flower_garden" || K === "orchard" ? 2 : 3;
    for (const d of conn) { const [ex, ey] = edgeMid(ox, oy, d); corridor(ex, ey, hx, hy, roadHalf); }
    if (!conn.length) Sset(hx, hy, T.ROAD);
    else if (g[hy][hx] !== T.FLOOR) Sset(hx, hy, T.ROAD); // 保证 hub 可走（plaza/water 中央保留地板）
  }

  // 富集模式：按 family 铺底 + buildTileContentLayout（大建筑/切顶内饰/摊位/地标），最后刻路。
  function renderCellRich(cell) {
    const ox = cell.col * blk, oy = cell.row * blk, hx = ox + HALF, hy = oy + HALF;
    const K = cell.kind, conn = cell.connects, fam = familyOf(K);
    const fill = (pred, v) => { for (let ly = 0; ly < blk; ly++) for (let lx = 0; lx < blk; lx++) { const x = ox + lx, y = oy + ly; if (pred(lx, ly, x, y)) Sset(x, y, v); } };

    // ① 富集铺底（主题 theme 与 kind 解耦：一格可"竹林背景 + 居所"）。bk = cell.theme || family。
    const bk = cell.theme || fam;
    if (bk === "water") {
      const rr = blk * 0.42;
      fill((lx, ly) => { const dx = (lx - HALF) / rr, dy = (ly - HALF) / (rr * 0.86); return dx * dx + dy * dy <= 1; }, T.WATER);
      for (let ly = HALF - 2; ly <= HALF + 2; ly++) for (let lx = HALF - 2; lx <= HALF + 2; lx++) Sset(ox + lx, oy + ly, T.FLOOR);
      fill((lx, ly, x, y) => rnd(x, y, 2) < 0.04, T.FLOWER);
    } else if (bk === "bamboo") { // 潇湘馆：千竿翠竹（密林，留居所/路）。
      fill((lx, ly, x, y) => rnd(x, y, 9) < 0.6 && (Math.abs(lx - HALF) > 5 || Math.abs(ly - HALF) > 5), T.TREE);
    } else if (bk === "rockery") { // 蘅芜苑/假山：太湖石景 + 几株藤萝。
      fill((lx, ly, x, y) => rnd(x, y, 3) < 0.42 && (Math.abs(lx - HALF) > 4 || Math.abs(ly - HALF) > 4), T.ROCK);
      fill((lx, ly, x, y) => rnd(x, y, 8) < 0.06, T.TREE);
    } else if (bk === "flower" || bk === "garden") {
      fill((lx, ly, x, y) => rnd(x, y, 2) < 0.42, T.FLOWER);
      for (let k = 0; k < 6; k++) Sset(ox + 8 + ((rnd(ox, oy, k) * 48) | 0), oy + 8 + ((rnd(oy, ox, k + 9) * 48) | 0), T.ROCK);
    } else if (bk === "farm") {
      fill((lx, ly) => (((lx + 2) % 6) < 2) && (((ly + 2) % 6) < 2), T.TREE);
      fill((lx, ly, x, y) => rnd(x, y, 6) < 0.06, T.FLOWER);
    } else if (bk === "wilderness") {
      fill((lx, ly, x, y) => rnd(x, y, 3) < 0.45 && (Math.abs(lx - HALF) > 4 || Math.abs(ly - HALF) > 4), T.TREE);
      fill((lx, ly, x, y) => rnd(x, y, 8) < 0.12, T.ROCK);
    } else { // builtup / courtyard / plaza：石板地坪(可走) + 少量庭院树。
      fill((lx, ly, x, y) => rnd(x, y, 5) < 0.24, T.FLOOR);
      fill((lx, ly, x, y) => rnd(x, y, 7) < 0.04 && (Math.abs(lx - HALF) > 10 || Math.abs(ly - HALF) > 10), T.TREE);
    }

    // ② 富集内容。cell.compound → 一座四合院落(多间房围天井连成、占多格)；否则 → 富集离散内容。
    let cellIA;
    if (cell.compound) {
      const cw = 24, ch = 22, mC = 3; // 角落院落，留出格心传送十字
      const corners = [[mC, mC], [blk - mC - cw, mC], [mC, blk - mC - ch], [blk - mC - cw, blk - mC - ch]];
      const [px, py] = corners[Math.floor(rnd(cell.row * 3 + 1, cell.col * 5 + 2, 50) * 4) % 4]; // 角落放置 → 不挡格心传送十字
      const compCx = px + (cw >> 1), compCy = py + (ch >> 1), gdx = HALF - compCx, gdy = HALF - compCy;
      const gateSide = Math.abs(gdx) >= Math.abs(gdy) ? (gdx >= 0 ? "E" : "W") : (gdy >= 0 ? "S" : "N"); // 宅门朝格心
      const preset = (cell.buildings && cell.buildings[0] && cell.buildings[0].interiorPreset) || (familyOf(K) === "builtup" ? "house_bedroom_living" : "study_room");
      const comp = buildCompound(cw, ch, gateSide, preset, seed * 31 + cell.row * 7 + cell.col);
      for (const s of comp.stamps) Sset(ox + px + s.x, oy + py + s.y, s.tile);
      cellIA = comp.anchors.map((a, i) => ({ id: `${cell.row}-${cell.col}-c${i}`, type: a.type, x: px + a.x, y: py + a.y }));
      corridor(ox + px + comp.gate.x, oy + py + comp.gate.y, hx, hy, 0); // 宅门 → 格心园径(穿园林)
      plans.push({ row: cell.row, col: cell.col, kind: K, connects: conn, compound: true, items: [{ kind: "compound", x: px, y: py, w: cw, h: ch, gate: comp.gate, preset }], anchors: cellIA, interactionAnchors: cellIA, counts: { landmarks: 0, buildings: 1, largeBuildings: 1, visibleInteriors: 1, stalls: 0, propGroups: 0, interactions: cellIA.length }, fallbacksApplied: [] });
    } else {
      const normTile = normalizeTileContent(cell, seed);
      const layout = buildTileContentLayout(normTile, { blk, seed });
      for (const it of layout.items) {
        if (it.kind === "building") {
          for (let yy = 0; yy < it.h; yy++) for (let xx = 0; xx < it.w; xx++) { const border = xx === 0 || yy === 0 || xx === it.w - 1 || yy === it.h - 1; Sset(ox + it.x + xx, oy + it.y + yy, border ? T.WALL : T.FLOOR); }
          if (it.door) for (let yy = 0; yy < it.door.h; yy++) for (let xx = 0; xx < it.door.w; xx++) Sset(ox + it.door.x + xx, oy + it.door.y + yy, T.FLOOR);
          for (const f of (it.furniture || [])) { const fw = f.w || 1, fh = f.h || 1; for (let fy = 0; fy < fh; fy++) for (let fx = 0; fx < fw; fx++) Sset(ox + it.x + f.x + fx, oy + it.y + f.y + fy, f.tile); }
        } else if (it.kind === "landmark") {
          for (let yy = 0; yy < it.h; yy++) for (let xx = 0; xx < it.w; xx++) Sset(ox + it.x + xx, oy + it.y + yy, T.LANDMARK);
        } else { // stall / propGroup / decor
          for (let yy = 0; yy < it.h; yy++) for (let xx = 0; xx < it.w; xx++) Sset(ox + it.x + xx, oy + it.y + yy, it.tile);
        }
      }
      for (const a of (layout.interactionAnchors || [])) { const ax = ox + a.x, ay = oy + a.y; if (inb(ax, ay) && g[ay][ax] === T.GRASS) Sset(ax, ay, T.ANCHOR); }
      plans.push({ row: cell.row, col: cell.col, kind: K, connects: conn, items: layout.items, anchors: layout.anchors, interactionAnchors: layout.interactionAnchors, counts: layout.counts, fallbacksApplied: layout.fallbacksApplied });
      cellIA = layout.interactionAnchors;
    }

    // ②.5 园径：仅当背景为阻挡型(竹林/山石/野/田/水)时，从每个互动锚点 → 格心刻窄路，保证可达；
    //        builtup/园圃 背景本就可走(石板/花圃)，不刻路以保留覆盖密度。
    if (["bamboo", "rockery", "wilderness", "farm", "water"].includes(bk)) {
      for (const a of (cellIA || [])) { if (inb(ox + a.x, oy + a.y)) corridor(ox + a.x, oy + a.y, hx, hy, 0); }
    }

    // ③ 刻主路（权威覆盖；内容已避开 spoke 带）。
    const roadHalf = fam === "builtup" ? 3 : 2;
    for (const d of conn) { const [ex, ey] = edgeMid(ox, oy, d); corridor(ex, ey, hx, hy, roadHalf); }
    if (!conn.length) Sset(hx, hy, T.ROAD);
    else if (g[hy][hx] !== T.FLOOR) Sset(hx, hy, T.ROAD);
  }

  const rawCells = (design.cells || []).filter((c) => c && c.row != null && c.col != null);
  const cells = rawCells.map((c) => ({ ...c, connects: dirsOf(c) })); // 归一 connects 为方向数组（portal/连通/spoke 统一）。
  for (const c of cells) (rich ? renderCellRich : renderCell)(c);
  const pset = new Map();
  for (const c of cells) for (const d of (c.connects || [])) { if (!DIR[d]) continue; const [x, y] = edgeMid(c.col * blk, c.row * blk, d); pset.set(`${x},${y}`, { x, y }); }
  const portals = [...pset.values()];
  const collision = deriveCollision(g);
  const connectivity = checkConnectivity(cells, n);
  const result = { worldName: design.worldName || "", n, blk, gridW: big, gridH: big, grid: g, cells, plans, portals, collision, blockedRatio: blockedRatio(collision), connectivity };
  if (rich) result.playability = scoreWorldPlayability(result);
  return result;
}
