// generators/map/src/grid-content.mjs
// 九宫格「内容层」—— 纯确定性，无 sharp / 无 IO（可被 root vitest import）。
// 职责（WX-GEN-REQ-007 / 008）：
//   · 内容词汇表（tile 类型 T / 调色板 PALETTE / 可走集 WALKABLE / 设计层 KINDS）—— 单一真相，grid-world.mjs 再导出。
//   · CONTENT_BUDGETS：按 kind 给「离散可摆物」(buildings/structures/stalls/props) 的 [min,max] 数量预算。
//   · planCellContent(cell)：按预算【确定性】挑类型/数量/坐标，避开「传送走廊」(各连通边中点→格心的主路带)。
//   · validateContentDensity(layout)：量化校验「不太空」(覆盖率 / 子区填充 / 格内可走连通)。
// 红线：LLM 只产 design（kind+连通）；本层把「摆哪+多少」确定性导出。无挂钟 / 无 Math.random。

export const T = {
  GRASS: 0, WALL: 1, WATER: 2, TREE: 3, ROAD: 4, BRIDGE: 5, FLOOR: 6, ROCK: 7, FLOWER: 8, STALL: 9, PROP: 10,
  // —— 家具 / 切顶内饰（11–20，0–10 永不重编号）。通用两种 + 专用六种，使语义草图与上皮提示词能区分床/柜台/炉/砧。——
  FURNITURE_SOLID: 11, // 通用阻挡家具（橱柜/大瓮/箱堆）           阻挡
  FURNITURE_SOFT: 12,  // 通用非阻挡陈设（地毯/坐垫/草席/矮凳）     可走
  COUNTER: 13,         // 商铺/客栈/茶肆柜台、吧台（正面交互）      阻挡
  BED: 14,             // 床 / 卧榻                                 阻挡
  FORGE: 15,           // 铁匠炉 / 灶 / 炉膛                        阻挡
  ANVIL: 16,           // 铁砧 / 工作墩                            阻挡
  SHELF: 17,           // 货架 / 药柜 / 书架 / 仓储架              阻挡
  TABLE: 18,           // 桌 / 案 / 餐桌 / 工作台面                阻挡
  LANDMARK: 19,        // 牌坊/井/碑/像（视觉主体）                阻挡
  ANCHOR: 20,          // 互动锚点地面标记（招牌脚/店铺垫）        可走
};
/** 渲染用共享调色板（块间同色连续）。9=摊位棚(橙棕)；10=实体装饰(暖棕灰)；11–20=家具/地标/锚点。 */
export const PALETTE = {
  0: [110, 158, 92], 1: [120, 86, 64], 2: [74, 128, 186], 3: [42, 104, 58], 4: [196, 176, 132],
  5: [150, 112, 74], 6: [208, 190, 150], 7: [152, 150, 148], 8: [212, 118, 156], 9: [222, 150, 70], 10: [122, 96, 72],
  11: [150, 120, 86], 12: [196, 170, 120], 13: [176, 120, 72], 14: [120, 140, 176], 15: [200, 90, 50],
  16: [90, 92, 98], 17: [150, 128, 92], 18: [170, 140, 96], 19: [110, 108, 116], 20: [210, 200, 150],
};
/** 可走类型：草/路/桥/室内地板/花圃/摊位/软陈设/锚点；其余阻挡。 */
export const WALKABLE = new Set([T.GRASS, T.ROAD, T.BRIDGE, T.FLOOR, T.FLOWER, T.STALL, T.FURNITURE_SOFT, T.ANCHOR]);
/** 阻挡型家具集合（内饰布局 + 评分"有设备/生活物件"判定用）。 */
export const SOLID_FURNITURE = new Set([T.FURNITURE_SOLID, T.COUNTER, T.BED, T.FORGE, T.ANVIL, T.SHELF, T.TABLE]);
/** 全部家具（含软陈设）。 */
export const ALL_FURNITURE = new Set([...SOLID_FURNITURE, T.FURNITURE_SOFT]);
/** 设计层允许的格类型（旧 8 种；新富集 V2 kind 见 grid-rich.mjs#KIND_ALIAS）。 */
export const KINDS = ["courtyard_building", "water_feature", "bamboo_grove", "flower_garden", "rockery_hill", "plaza_pavilion", "orchard", "path_garden"];

// 坐标种子伪随机（无 Math.random / 挂钟 → 同坐标恒定 → 确定性字节稳定）。
export const rnd = (x, y, s) => {
  let h = (x * 73856093) ^ (y * 19349663) ^ (s * 83492791);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
};

/**
 * 离散可摆物预算（每格数量区间 [min,max]）。花木/竹/石等「铺底覆盖」不在此计数，由 renderCell 的 kind 背景填充。
 * 这里只管【可摆、可交互、撑场面】的离散物：建筑 / 亭台水榭等结构 / 摊位 / 推车木桶等装饰。
 */
export const CONTENT_BUDGETS = {
  courtyard_building: { buildings: [2, 3], structures: [0, 1], stalls: [1, 2], props: [5, 8] },
  plaza_pavilion: { buildings: [0, 1], structures: [1, 2], stalls: [3, 5], props: [6, 10] },
  water_feature: { buildings: [0, 0], structures: [0, 1], stalls: [0, 1], props: [2, 4] },
  bamboo_grove: { buildings: [0, 0], structures: [0, 1], stalls: [0, 0], props: [2, 4] },
  flower_garden: { buildings: [0, 0], structures: [0, 1], stalls: [0, 1], props: [3, 5] },
  rockery_hill: { buildings: [0, 0], structures: [0, 1], stalls: [0, 0], props: [2, 4] },
  orchard: { buildings: [0, 1], structures: [0, 0], stalls: [0, 1], props: [3, 5] },
  path_garden: { buildings: [0, 1], structures: [0, 1], stalls: [1, 2], props: [5, 8] },
};

const DIR = { N: 1, S: 1, E: 1, W: 1 };
const HKEY = (x, y) => `${x},${y}`;

/** 在 [min,max] 内确定性取一个整数（按格坐标 + salt 播种）。 */
export function pickCount([min, max], r, c, salt) {
  if (max <= min) return min;
  return min + Math.floor(rnd(r * 131 + 7, c * 197 + 13, salt) * (max - min + 1));
}

/**
 * 「传送走廊」保护掩码：各连通边中点 → 格心的主路带（含格心 hub），内容不得占用，保证穿行不被堵。
 * @returns {Set<string>} 本格局部坐标 "x,y" 集合
 */
export function spokeCells(connects, blk, half = 3) {
  const HALF = blk >> 1;
  const set = new Set();
  const addV = (y0, y1) => { for (let y = y0; y <= y1; y++) for (let dx = -half; dx <= half; dx++) set.add(HKEY(HALF + dx, y)); };
  const addH = (x0, x1) => { for (let x = x0; x <= x1; x++) for (let dy = -half; dy <= half; dy++) set.add(HKEY(x, HALF + dy)); };
  const conn = connects || [];
  if (conn.includes("N")) addV(0, HALF);
  if (conn.includes("S")) addV(HALF, blk - 1);
  if (conn.includes("W")) addH(0, HALF);
  if (conn.includes("E")) addH(HALF, blk - 1);
  for (let y = HALF - 5; y <= HALF + 5; y++) for (let x = HALF - 5; x <= HALF + 5; x++) set.add(HKEY(x, y)); // 格心 hub
  return set;
}

// 各 kind 的铺底花木 tile（撑覆盖率的背景，不计入离散预算）。
export const BACKDROP_VEG = {
  bamboo_grove: T.TREE, orchard: T.TREE, flower_garden: T.FLOWER, rockery_hill: T.ROCK,
  water_feature: T.FLOWER, plaza_pavilion: T.TREE, courtyard_building: T.TREE, path_garden: T.TREE,
};

/**
 * 按预算确定性规划一格的离散内容（类型 + 数量 + 局部坐标）。纯函数。
 * @param {{row:number,col:number,kind:string,connects?:string[],area?:string}} cell
 * @param {number} [blk=64]
 * @returns {{ kind:string, counts:{buildings:number,structures:number,stalls:number,props:number}, items:Array, anchors:Array }}
 *   item: { kind:'building'|'structure'|'stall'|'prop', x,y,w,h, tile, frame?:bool, posts?:bool, door?:{x,y,w,h} }
 *   anchor: { type:'shop'|'enter'|'inspect', x,y }  （局部像素中心，bundle 元数据用）
 */
export function planCellContent(cell, blk = 64) {
  const m = 4, HALF = blk >> 1;
  const r = cell.row, c = cell.col, kind = cell.kind;
  const budget = CONTENT_BUDGETS[kind] || CONTENT_BUDGETS.path_garden;
  const protectedSet = spokeCells(cell.connects, blk, 3);
  const occupied = new Set();
  const items = [];
  const anchors = [];

  const within = (x, y, w, h) => x >= m && y >= m && x + w <= blk - m && y + h <= blk - m;
  const free = (x, y, w, h) => {
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) {
      const k = HKEY(xx, yy);
      if (occupied.has(k) || protectedSet.has(k)) return false;
    }
    return true;
  };
  const mark = (x, y, w, h) => { for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) occupied.add(HKEY(xx, yy)); };
  const candidates = (w, h) => {
    const sx = Math.max(2, w >> 1), sy = Math.max(2, h >> 1), out = [];
    for (let y = m; y + h <= blk - m; y += sy) for (let x = m; x + w <= blk - m; x += sx) out.push({ x, y });
    return out;
  };
  // 确定性放置：候选格按 hash 全序排序，依次取首批可放下者。
  const place = (count, w, h, salt, mk) => {
    if (count <= 0) return 0;
    const cands = candidates(w, h);
    cands.sort((a, b) => (rnd(a.x, a.y, salt) - rnd(b.x, b.y, salt)) || (a.y - b.y) || (a.x - b.x));
    let n = 0;
    for (const p of cands) {
      if (n >= count) break;
      if (!within(p.x, p.y, w, h) || !free(p.x, p.y, w, h)) continue;
      mark(p.x, p.y, w, h);
      mk(p.x, p.y);
      n++;
    }
    return n;
  };

  const nB = pickCount(budget.buildings, r, c, 11);
  const nS = pickCount(budget.structures, r, c, 12);
  const nSt = pickCount(budget.stalls, r, c, 13);
  const nP = pickCount(budget.props, r, c, 14);

  // 建筑：墙框 + 室内地板 + 朝格心一侧开 2 宽门。courtyard 用大屋，其余用小屋。
  const bw = kind === "courtyard_building" ? 12 : 10;
  const bh = kind === "courtyard_building" ? 9 : 7;
  const builtBuildings = place(nB, bw, bh, 11, (x, y) => {
    const faceSouth = y + bh / 2 < HALF; // 在上半 → 门朝南(下)；下半 → 门朝北(上)
    const doorY = faceSouth ? y + bh - 1 : y;
    const doorX = x + ((bw >> 1) - 1);
    const door = { x: doorX, y: doorY, w: 2, h: 1 };
    items.push({ kind: "building", x, y, w: bw, h: bh, tile: T.FLOOR, frame: true, door });
    anchors.push({ type: "enter", x: doorX + 1, y: doorY });
  });

  // 结构：5×5 平台（地板 + 四角立柱），亭/榭。
  const builtStructures = place(nS, 5, 5, 12, (x, y) => {
    items.push({ kind: "structure", x, y, w: 5, h: 5, tile: T.FLOOR, posts: true });
    anchors.push({ type: "inspect", x: x + 2, y: y + 2 });
  });

  // 摊位：3×2 STALL（可走），市集密度。
  const builtStalls = place(nSt, 3, 2, 13, (x, y) => {
    items.push({ kind: "stall", x, y, w: 3, h: 2, tile: T.STALL });
    anchors.push({ type: "shop", x: x + 1, y: y + 1 });
  });

  // 装饰：1×1 PROP（推车/木桶/木箱，阻挡），点缀路边/空地。
  const builtProps = place(nP, 1, 1, 14, (x, y) => {
    items.push({ kind: "prop", x, y, w: 1, h: 1, tile: T.PROP });
  });

  return {
    kind,
    counts: { buildings: builtBuildings, structures: builtStructures, stalls: builtStalls, props: builtProps },
    items,
    anchors,
  };
}

// —— 校验 ——
const CONTENT_TILES = new Set([
  T.WALL, T.WATER, T.TREE, T.FLOOR, T.ROCK, T.FLOWER, T.STALL, T.PROP,
  T.FURNITURE_SOLID, T.FURNITURE_SOFT, T.COUNTER, T.BED, T.FORGE, T.ANVIL, T.SHELF, T.TABLE, T.LANDMARK, T.ANCHOR,
]);
// 「不太空」覆盖率区间（内容 tile 占整格比例）：下限保证有景物，上限保证不堵死。
const COVERAGE = { min: 0.06, max: 0.92 };
const SUBREGION_DIV = 4; // 4×4=16 子区
const MIN_FILLED_SUBREGIONS = 10;

const edgeMidLocal = (dir, blk) => {
  const HALF = blk >> 1;
  return dir === "N" ? { x: HALF, y: 0 } : dir === "S" ? { x: HALF, y: blk - 1 }
    : dir === "W" ? { x: 0, y: HALF } : { x: blk - 1, y: HALF };
};

/** 在某格子网格里从格心 flood-fill 可走集合，并返回是否能到达指定边中点。 */
function reachableEdgesIn(sub, blk, connects) {
  const HALF = blk >> 1;
  const walk = (x, y) => x >= 0 && y >= 0 && x < blk && y < blk && WALKABLE.has(sub[y][x]);
  const seen = new Set();
  const start = [];
  // 从格心附近找一个可走起点（hub 应被刻成路/地板）。
  for (let d = 0; d <= 6 && start.length === 0; d++) {
    for (let dy = -d; dy <= d; dy++) for (let dx = -d; dx <= d; dx++) {
      if (walk(HALF + dx, HALF + dy)) { start.push([HALF + dx, HALF + dy]); break; }
    }
  }
  if (start.length) {
    const q = [start[0]]; seen.add(HKEY(start[0][0], start[0][1]));
    while (q.length) {
      const [x, y] = q.shift();
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (walk(nx, ny) && !seen.has(HKEY(nx, ny))) { seen.add(HKEY(nx, ny)); q.push([nx, ny]); }
      }
    }
  }
  const result = {};
  for (const dir of (connects || [])) {
    if (!DIR[dir]) continue;
    const e = edgeMidLocal(dir, blk);
    // 边中点本身或其内侧一格可走且可达即视为通。
    const probes = [[e.x, e.y], [Math.min(blk - 1, Math.max(0, e.x + (dir === "W" ? 1 : dir === "E" ? -1 : 0))), Math.min(blk - 1, Math.max(0, e.y + (dir === "N" ? 1 : dir === "S" ? -1 : 0)))]];
    result[dir] = probes.some(([px, py]) => seen.has(HKEY(px, py)));
  }
  return result;
}

/**
 * 量化校验「内容密度」（WX-GEN-REQ-008）。
 * @param {{grid:number[][], cells:Array, blk:number}} layout  buildGridLayout 产物
 * @returns {{ ok:boolean, perCell:Array, issues:string[] }}
 */
export function validateContentDensity(layout, opts = {}) {
  const blk = layout.blk || 64;
  const grid = layout.grid;
  const minCoverage = opts.minCoverage ?? COVERAGE.min;
  const maxCoverage = opts.maxCoverage ?? COVERAGE.max;
  const minFilled = opts.minFilledSubregions ?? MIN_FILLED_SUBREGIONS;
  const perCell = [];
  const issues = [];

  for (const cell of (layout.cells || [])) {
    const ox = cell.col * blk, oy = cell.row * blk;
    const id = `${cell.row},${cell.col}`;
    // 抽出本格 sub-grid。
    const sub = [];
    let content = 0;
    for (let y = 0; y < blk; y++) {
      const row = new Array(blk);
      for (let x = 0; x < blk; x++) {
        const v = grid[oy + y][ox + x];
        row[x] = v;
        if (CONTENT_TILES.has(v)) content++;
      }
      sub.push(row);
    }
    const coverage = content / (blk * blk);
    // 子区填充。
    const step = blk / SUBREGION_DIV;
    let filled = 0;
    for (let sy = 0; sy < SUBREGION_DIV; sy++) for (let sx = 0; sx < SUBREGION_DIV; sx++) {
      let has = false;
      for (let y = sy * step; y < (sy + 1) * step && !has; y++) for (let x = sx * step; x < (sx + 1) * step; x++) {
        if (CONTENT_TILES.has(sub[y][x])) { has = true; break; }
      }
      if (has) filled++;
    }
    const reachable = reachableEdgesIn(sub, blk, cell.connects);
    const unreachableEdges = Object.entries(reachable).filter(([, ok]) => !ok).map(([d]) => d);

    const cellIssues = [];
    if (coverage < minCoverage) cellIssues.push(`覆盖率过低(${(coverage * 100).toFixed(1)}% < ${(minCoverage * 100).toFixed(0)}%)→太空`);
    if (coverage > maxCoverage) cellIssues.push(`覆盖率过高(${(coverage * 100).toFixed(1)}%)→可能堵死`);
    if (filled < minFilled) cellIssues.push(`空白象限过多(填充子区 ${filled}/16 < ${minFilled})`);
    if (unreachableEdges.length) cellIssues.push(`传送口不可达: ${unreachableEdges.join(",")}`);

    if (cellIssues.length) issues.push(`格(${id})[${cell.kind}]: ${cellIssues.join("; ")}`);
    perCell.push({ id, kind: cell.kind, coverage, filledSubregions: filled, reachableEdges: reachable, issues: cellIssues });
  }

  return { ok: issues.length === 0, perCell, issues };
}
