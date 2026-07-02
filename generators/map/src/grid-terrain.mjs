// generators/map/src/grid-terrain.mjs
// WX-GEN-REQ-013 — 全局「地形掩码层」：在连续世界坐标里刷不规则、跨 tile 的地形
//   （河 / 湖 / 林 / 花田 / 农田 / 石），用以「去棋盘化」—— 地形不再是每格的轴对齐矩形。
//
// 纯确定性：无 sharp / 无 IO / 无 Math.random / 无 Date.now。一切随机性来自 grid-content 的 `rnd`
//   （整数坐标 + seed 播种）→ 同输入同字节。
//
// 与 grid-global-blueprint 的协作（集成方约定，见文件尾说明）：
//   · 先在世界坐标里放好 GRASS 底图 + POI（blueprint 做）；
//   · 调 paintTerrain(grid, {n, blk, seed, pois, design}) —— 只覆写仍为 GRASS 的格，刷河/湖/林/花/农/石；
//   · 再刷道路（blueprint 做，roads-last 权威覆盖地形）；
//   · 道路刷完后调 clearAroundRoads(grid, roadCenters) 把贴着路心的阻挡地形（树/石，非水）清回草地，
//     防止路被地形挤成 1 宽峡谷。
//
// 红线：领域无关、纯函数；地形只是「背景真值」，碰撞/可走由 tile 类型决定（与 WALKABLE 一致）。

import { T, WALKABLE, rnd } from "./grid-content.mjs";

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
// 平滑插值缓和（quintic smootherstep）→ 噪声更自然、不出现线性棱。
const smooth = (t) => t * t * t * (t * (t * 6 - 15) + 10);

/**
 * 晶格值噪声（value noise）：在整数晶格点上取 rnd 作为格点值，双线性 + smootherstep 插值。纯函数。
 * @returns {number} [0,1)
 */
export function valueNoise(x, y, seed) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = x0 + 1, y1 = y0 + 1;
  const fx = smooth(x - x0), fy = smooth(y - y0);
  const v00 = rnd(x0, y0, seed), v10 = rnd(x1, y0, seed);
  const v01 = rnd(x0, y1, seed), v11 = rnd(x1, y1, seed);
  const top = lerp(v00, v10, fx);
  const bot = lerp(v01, v11, fx);
  return lerp(top, bot, fy);
}

/**
 * 分形布朗运动（fBm）：多倍频 valueNoise 累加（频率倍增、振幅减半），归一化到 [0,1)。纯函数。
 * @param {number} [octaves=4]
 * @returns {number} [0,1)
 */
export function fbm(x, y, seed, octaves = 4) {
  let amp = 1, freq = 1, sum = 0, norm = 0;
  for (let o = 0; o < octaves; o++) {
    // 每倍频换一个 seed 偏移 + 频率偏移，避免各倍频对齐造成网格感。
    sum += amp * valueNoise(x * freq + o * 19.7, y * freq + o * 11.3, seed + o * 1013);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  const v = sum / (norm || 1);
  return v < 0 ? 0 : v >= 1 ? 0.9999999 : v;
}

// —— Catmull-Rom 样条（穿过控制点；端点幻象复制 → 起止精确）。与 blueprint 同款思路，本模块自带以保独立。——
function catmullRom(ctrl, samplesPerSeg) {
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

// kind → 地形类别（决定 POI 影响区内刷哪种自然地形）。未列出的 kind 不刷自然地形。
const KIND_TERRAIN = {
  garden: "flower", flower_garden: "flower", 苑: "flower",
  bamboo_grove: "forest", grove: "forest", wilderness: "forest", forest: "forest", woods: "forest", 林: "forest",
  orchard: "farm", farm: "farm", farmland: "farm", field: "farm", 田: "farm", village: "farm",
  rockery_hill: "rock", rockery: "rock", hill: "rock", mountain: "rock", quarry: "rock", 山: "rock",
  temple: "forest", 寺: "forest", 庙: "forest",
};

// 每 POI 显式地形主题（优先于 kind 派生）：让「潇湘馆专出竹、蘅芜苑专出石、稻香村专出田、藕香榭临池」精准成立。
const THEME_TO_CAT = {
  bamboo: "forest", forest: "forest", woods: "forest",
  rock: "rock", rockery: "rock", stone: "rock", hill: "rock",
  farm: "farm", field: "farm", rice: "farm",
  flower: "flower", garden: "flower", blossom: "flower",
  water: "water", pond: "water", lake: "water",
};

const TERRAIN_TILE = { forest: T.TREE, flower: T.FLOWER, rock: T.ROCK };

/**
 * 全局地形刷涂。**就地修改** grid，只覆写当前 === T.GRASS 的格（绝不覆盖已有非草地）。
 * @param {number[][]} grid  worldH×worldW，世界坐标，值为 T.* （blueprint 先填 GRASS）
 * @param {{ n:number, blk:number, seed:number, pois:Array<{x,y,kind,priority?}>, design?:object }} opts
 * @returns {{ blocked:Set<number>, water:Set<number>, info:object }}
 *   blocked/water 中是 `y*world + x` 索引：blocked=阻挡地形(TREE/ROCK/WATER)；water=水格(WATER)。
 */
export function paintTerrain(grid, opts) {
  const n = opts.n, blk = opts.blk, seed = (opts.seed | 0);
  const world = n * blk;
  const pois = opts.pois || [];
  const blocked = new Set();
  const water = new Set();
  const inb = (x, y) => x >= 0 && y >= 0 && x < world && y < world;

  // POI 周围保护半径（草地保留，给道路/建筑留地）。dense 模式调小 → 地形贴近院落、少裸边。
  const KEEP_CLEAR = opts.keepClear ?? 7;
  const keepClear = (x, y) => {
    for (const p of pois) {
      const dx = x - p.x, dy = y - p.y;
      if (dx * dx + dy * dy <= KEEP_CLEAR * KEEP_CLEAR) return true;
    }
    return false;
  };

  // 只覆写草地 + 不在保护圈内 → 落地形并登记碰撞。
  const paint = (x, y, tile) => {
    if (!inb(x, y) || grid[y][x] !== T.GRASS) return false;
    if (keepClear(x, y)) return false;
    grid[y][x] = tile;
    const idx = y * world + x;
    if (tile === T.WATER) { water.add(idx); blocked.add(idx); }
    else if (tile === T.TREE || tile === T.ROCK) blocked.add(idx);
    return true;
  };

  const info = { river: 0, lake: 0, forest: 0, flower: 0, farm: 0, rock: 0, lakeCenters: [], riverWidth: 0 };

  // ———————————————————————————— ① 河流 ————————————————————————————
  // 从一条世界边到对面/相邻边，途经 core POI 附近的弯，Catmull-Rom 曲线，宽 3–6，刷 WATER。
  info.riverWidth = paintRiver(grid, { world, blk, seed, pois, paint, water, blocked });
  for (const i of water) info.river++; // 河+湖会再加，这里先粗记（最终用 water.size 更准，info 仅诊断）。
  info.river = water.size;

  // ———————————————————————————— ② 湖泊 ————————————————————————————
  // 偏心的 metaball（高斯和）水团，不规则、不在世界正中。刷 WATER。
  // 若已有 POI 显式 water 主题（如藕香榭临池）→ 不再加随机湖，避免双湖；由 POI 池替代。
  const hasWaterTheme = pois.some((p) => p.theme === "water" || p.theme === "pond" || p.theme === "lake");
  const beforeLake = water.size;
  if (!hasWaterTheme) paintLake(grid, { world, blk, seed, pois, paint, info });
  info.lake = water.size - beforeLake;

  // ——————————————————— ③ POI 影响区自然地形（优先 poi.theme，其次 kind 派生）———————————————————
  for (let i = 0; i < pois.length; i++) {
    const poi = pois[i];
    const cat = poi.theme ? THEME_TO_CAT[poi.theme] : KIND_TERRAIN[poi.kind];
    if (!cat) continue;
    // 影响半径随优先级略增；core(优先级3)较小，叶子较大 → 野地/园林铺得开。
    const pri = poi.priority || 1;
    const radius = clamp(Math.round(blk * (0.32 - pri * 0.02)), 8, Math.floor(blk * 0.46));
    if (cat === "water") { // 临池：在 POI 旁刷小水团（keepClear 保中心 → 院落临水而非泡水）。
      const before = water.size;
      paintPond(grid, { poi, world, blk, seed: seed + i * 131 + 7, paint });
      info.lake += water.size - before;
      continue;
    }
    const dense = poi.theme === "bamboo"; // 潇湘馆千竿翠竹 → 更密。
    const cnt = paintPatch(grid, { cat, poi, radius, world, seed: seed + i * 131 + 7, paint, dense });
    info[cat] += cnt;
  }

  return { blocked, water, info };
}

// 河流：选两条不同的世界边作起讫，控制点串成穿过 core 附近弯的曲线，沿曲线按宽度盘刷 WATER。
function paintRiver(grid, { world, blk, seed, pois, paint }) {
  const core = pois[0] || { x: world / 2, y: world / 2 };
  // 选起/止边：用 seed 确定性挑两条不同边，确保曲线跨图（对角/弯，非轴对齐）。
  const edges = ["N", "S", "E", "W"];
  const ei0 = Math.floor(rnd(11, 23, seed + 5) * 4) % 4;
  let ei1 = (ei0 + 1 + Math.floor(rnd(31, 17, seed + 9) * 3)) % 4; // 与起边不同
  if (ei1 === ei0) ei1 = (ei0 + 2) % 4;
  const edgePoint = (dir, t) => {
    const m = Math.floor(blk * 0.5);
    const s = Math.floor(lerp(m, world - m, t));
    return dir === "N" ? { x: s, y: 0 } : dir === "S" ? { x: s, y: world - 1 }
      : dir === "W" ? { x: 0, y: s } : { x: world - 1, y: s };
  };
  const tA = 0.25 + rnd(3, 7, seed + 13) * 0.5;
  const tB = 0.25 + rnd(7, 3, seed + 19) * 0.5;
  const start = edgePoint(edges[ei0], tA);
  const end = edgePoint(edges[ei1], tB);

  // 经过 core 附近一个偏移点的弯（保证「途经核心 POI 附近的弯」）。
  const bendOff = blk * 0.4;
  const bend = {
    x: clamp(core.x + (rnd(5, 9, seed + 23) - 0.5) * bendOff, 4, world - 4),
    y: clamp(core.y + (rnd(9, 5, seed + 29) - 0.5) * bendOff, 4, world - 4),
  };
  // 再插一个中段控制点制造第二个弯 → 曲线更蜿蜒、确保跨多 tile。
  const mid = {
    x: clamp((start.x + bend.x) / 2 + (rnd(2, 4, seed + 31) - 0.5) * blk * 0.6, 4, world - 4),
    y: clamp((start.y + bend.y) / 2 + (rnd(4, 2, seed + 37) - 0.5) * blk * 0.6, 4, world - 4),
  };
  const ctrl = [start, mid, bend, end];
  const pts = catmullRom(ctrl, Math.max(24, blk));

  // 宽度沿线在 3–6 间用噪声起伏（半径 1.5–3）。
  for (const p of pts) {
    const cx = Math.round(p.x), cy = Math.round(p.y);
    const widthNoise = fbm(cx * 0.05, cy * 0.05, seed + 401, 3); // [0,1)
    const halfW = 1.5 + widthNoise * 1.5; // → 全宽 ~3..6
    const r = Math.ceil(halfW);
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      // 边缘用噪声扰动 → 河岸不规则（非平行直管）。
      const edgeJ = (fbm((cx + dx) * 0.12, (cy + dy) * 0.12, seed + 409, 2) - 0.5) * 1.6;
      if (Math.sqrt(dx * dx + dy * dy) <= halfW + edgeJ) paint(cx + dx, cy + dy, T.WATER);
    }
  }
  return 6; // 标称最大宽度（诊断用）。
}

// 湖泊：≥1 个 metaball（高斯和）水团，偏心（远离世界正中）、不规则。
function paintLake(grid, { world, blk, seed, pois, paint, info }) {
  // 偏心圆心：在四象限里选一个非中心区域，离正中 0.22~0.38*world。
  const cx0 = world / 2, cy0 = world / 2;
  const ang = rnd(13, 29, seed + 51) * Math.PI * 2;
  const rad = (0.22 + rnd(29, 13, seed + 53) * 0.16) * world;
  const center = {
    x: clamp(Math.round(cx0 + Math.cos(ang) * rad), blk >> 1, world - (blk >> 1)),
    y: clamp(Math.round(cy0 + Math.sin(ang) * rad), blk >> 1, world - (blk >> 1)),
  };
  info.lakeCenters.push({ x: center.x, y: center.y });

  // 3 个高斯团（一个主、两个偏移小团）→ metaball 非完美圆。
  const baseR = clamp(blk * 0.30, 8, blk * 0.55);
  const blobs = [];
  for (let b = 0; b < 3; b++) {
    const off = b === 0 ? 0 : baseR * (0.5 + rnd(b * 7 + 1, b * 5 + 3, seed + 61) * 0.6);
    const a = rnd(b * 11 + 2, b * 9 + 4, seed + 63) * Math.PI * 2;
    blobs.push({
      x: center.x + Math.cos(a) * off,
      y: center.y + Math.sin(a) * off,
      r: baseR * (b === 0 ? 1 : 0.55 + rnd(b * 3 + 5, b * 13 + 7, seed + 67) * 0.4),
    });
  }
  const reach = Math.ceil(baseR * 2.2);
  for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
    const x = center.x + dx, y = center.y + dy;
    if (x < 0 || y < 0 || x >= world || y >= world) continue;
    // metaball 场：sum of gaussians；阈值 + 噪声扰动边缘 → 不规则轮廓。
    let field = 0;
    for (const bl of blobs) {
      const ddx = x - bl.x, ddy = y - bl.y;
      field += Math.exp(-(ddx * ddx + ddy * ddy) / (2 * bl.r * bl.r * 0.5));
    }
    const edgeJ = (fbm(x * 0.10, y * 0.10, seed + 71, 3) - 0.5) * 0.5;
    if (field + edgeJ >= 0.62) paint(x, y, T.WATER);
  }
}

// POI 影响区里的自然地形斑块：在 poi 周围 radius 内，用 fBm 阈值刻不规则斑块（边缘天然毛糙、可跨 tile）。
function paintPatch(grid, { cat, poi, radius, world, seed, paint, dense }) {
  let cnt = 0;
  const r2 = radius * radius;
  // fBm 阈值：值越高斑块越稀疏；各类别略不同密度。dense（如竹林）阈值下调 → 更茂密。
  const baseTH = { forest: 0.50, flower: 0.52, rock: 0.56, farm: 0.48 }[cat] || 0.5;
  const TH = dense ? baseTH - 0.12 : baseTH;
  const tile = TERRAIN_TILE[cat];

  for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
    const x = poi.x + dx, y = poi.y + dy;
    if (x < 0 || y < 0 || x >= world || y >= world) continue;
    const d2 = dx * dx + dy * dy;
    if (d2 > r2) continue;
    // 径向衰减 → 中心密、边缘疏；与 fBm 合成 → 毛糙边。
    const falloff = 1 - Math.sqrt(d2) / radius; // [0,1]
    const noise = fbm(x * 0.09, y * 0.09, seed, 4);
    const v = noise * 0.65 + falloff * 0.45;
    if (v < TH) continue;

    if (cat === "farm") {
      // 农田：成行的树篱/作物（modulo 行），裁剪到这块不规则 fBm 掩码内 → 行状但边界不规则。
      const row = ((y % 3) === 0);
      if (row) cnt += paint(x, y, T.TREE) ? 1 : 0;
    } else {
      cnt += paint(x, y, tile) ? 1 : 0;
    }
  }
  return cnt;
}

// POI 旁小水团（藕香榭临池）：metaball 高斯和，偏 POI 一侧（keepClear 保中心 → 院落临水不泡水）。
function paintPond(grid, { poi, world, blk, seed, paint }) {
  const baseR = clamp(blk * 0.22, 6, Math.floor(blk * 0.4));
  const blobs = [];
  for (let b = 0; b < 2; b++) {
    const off = b === 0 ? baseR * 0.6 : baseR * (0.7 + rnd(b * 7 + 1, b * 5 + 3, seed + 61) * 0.6);
    const a = rnd(b * 11 + 2, b * 9 + 4, seed + 63) * Math.PI * 2;
    blobs.push({ x: poi.x + Math.cos(a) * off, y: poi.y + Math.sin(a) * off, r: baseR * (b === 0 ? 1 : 0.6) });
  }
  const reach = Math.ceil(baseR * 2.2);
  for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
    const x = poi.x + dx, y = poi.y + dy;
    if (x < 0 || y < 0 || x >= world || y >= world) continue;
    let field = 0;
    for (const bl of blobs) { const ddx = x - bl.x, ddy = y - bl.y; field += Math.exp(-(ddx * ddx + ddy * ddy) / (2 * bl.r * bl.r * 0.5)); }
    const edgeJ = (fbm(x * 0.11, y * 0.11, seed + 71, 3) - 0.5) * 0.5;
    if (field + edgeJ >= 0.6) paint(x, y, T.WATER);
  }
}

/**
 * 清理路心两侧的阻挡地形（树/石，**不动水** —— 水留给桥机制）。**就地修改** grid。
 * 防止地形把道路挤成 1 宽峡谷：每个路心采样点 `clearance` 格内的 TREE/ROCK 还原为 GRASS。
 * @param {number[][]} grid  世界坐标 tile 网格
 * @param {Array<{ pts:Array<{x,y}>, half:number }>} roadCenters  道路中心线（blueprint 的 roadCenters）
 * @param {{ clearance?:number }} [opts]
 * @returns {number} 被清理（还原成草地）的格数
 */
export function clearAroundRoads(grid, roadCenters, opts = {}) {
  const clearance = opts.clearance ?? 2;
  const world = grid.length ? grid[0].length : 0;
  const h = grid.length;
  let cleared = 0;
  for (const rc of (roadCenters || [])) {
    const reach = (rc.half || 0) + clearance;
    for (const p of (rc.pts || [])) {
      const cx = Math.round(p.x), cy = Math.round(p.y);
      for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
        const x = cx + dx, y = cy + dy;
        if (x < 0 || y < 0 || x >= world || y >= h) continue;
        const v = grid[y][x];
        if (v === T.TREE || v === T.ROCK) { grid[y][x] = T.GRASS; cleared++; }
      }
    }
  }
  return cleared;
}

/**
 * 园林地被加密（填空）：把剩余空草地铺成「花圃(可走) + 疏林 + 假山」的连续园景，杜绝大片裸草。
 * **就地修改** grid，只覆写 T.GRASS；阻挡型（疏林/假山）避开道路带 2 格。纯确定性。
 * 在 roads-last + clearAroundRoads 之后调用（roadMask 已知）；之后由 seal/connect 收敛连通。
 * @param {number[][]} grid
 * @param {{ n:number, blk:number, seed:number, roadMask?:Set<number> }} opts
 * @returns {{ flowers:number, trees:number, rocks:number }}
 */
export function paintGardenGround(grid, opts) {
  const n = opts.n, blk = opts.blk, seed = (opts.seed | 0), world = n * blk;
  const roadMask = opts.roadMask instanceof Set ? opts.roadMask : new Set();
  const nearRoad = (x, y, r) => {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (roadMask.has((y + dy) * world + (x + dx))) return true;
    return false;
  };
  let flowers = 0, trees = 0, rocks = 0;
  for (let y = 0; y < world; y++) for (let x = 0; x < world; x++) {
    if (grid[y][x] !== T.GRASS) continue;
    const region = fbm(x * 0.045, y * 0.045, seed + 777, 4); // 大尺度园区
    const fine = fbm(x * 0.16, y * 0.16, seed + 888, 3);     // 细部点缀
    if (fine > 0.80 && !nearRoad(x, y, 2)) { grid[y][x] = T.ROCK; rocks++; }       // 假山点
    else if (fine < 0.18 && !nearRoad(x, y, 2)) { grid[y][x] = T.TREE; trees++; }  // 疏林点
    else if (region > 0.55) { grid[y][x] = T.FLOWER; flowers++; }                  // 花圃斑块（可走）
    // 其余留作开敞草坪（呼吸感）→ 花圃/草坪/疏林/假山 拼花，非整片粉。
  }
  return { flowers, trees, rocks };
}

// 备注：WALKABLE 仅在此处引用以声明本模块与可走语义对齐（地形 tile 的可走性由 grid-content 单一真相决定）。
void WALKABLE;
