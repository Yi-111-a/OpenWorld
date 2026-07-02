// generators/map/src/grid-clusters.mjs
// 九宫格「聚落/建筑群」层 —— 纯确定性，无 sharp / 无 IO / 无 Math.random / 无 Date。
//
// 目标（替代「每 POI 散落一栋孤立建筑」）：每个 POI 长出一片【建筑群 / 聚落】，沿道路与水岸正面铺开
//   （商业 / 居住 / 工坊 / 码头 / 园林），复用既有「比例尺 + 内饰」原语（不重造建筑尺寸 / 内饰）。
//
// 复用（强制，不重复实现）：
//   · grid-content.mjs：{ T, WALKABLE, SOLID_FURNITURE, rnd, pickCount }（tile 词汇 + 坐标种子伪随机）。
//   · grid-rich.mjs   ：{ SCALE, KIND_PRESET_POOL, buildingSizeForPreset, placeInterior, buildCompound,
//                          INTERIOR_PRESETS, FURNITURE_FOOTPRINTS }（建筑尺寸由内容反推 + 切顶内饰 + 四合院）。
//
// 调用次序假设：layClusters 在【地形铺底后、roadMask 算出后、最后刻路之前】跑。
//   → roadMask（道路带 + 外扩）= 要避开的「将来是路」的格；blocked = 地形/水等阻挡格。
//   → 建筑/摊位避开二者；门朝最近 roadMask（将来即是路）并刻一小段 FLOOR 引路保证入口可达。
//
// 红线：同输入 → 同字节（坐标种子，无挂钟 / 无 Math.random）。每栋可进建筑 bbox 必须落在【单一 tile】内（不跨 blk）。

import { T, WALKABLE, SOLID_FURNITURE, rnd, pickCount } from "./grid-content.mjs";
import {
  SCALE, KIND_PRESET_POOL, buildingSizeForPreset, placeInterior, buildCompound,
} from "./grid-rich.mjs";

const HKEY = (x, y) => `${x},${y}`;
const DIRV = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] };
const SIDES = ["N", "S", "E", "W"];

// POI.kind → 聚落原型。未知 kind 回退 commercial（最稳的「有店有摊」聚落）。
const ARCHETYPE = {
  market: "commercial", commercial: "commercial", plaza_pavilion: "commercial",
  residential: "residential", village: "residential", courtyard: "residential", courtyard_building: "residential",
  workshop: "workshop",
  port: "dock",
  garden: "garden", flower_garden: "garden", water_feature: "garden", path_garden: "garden",
  temple: "notable", palace: "notable",
  farm: "residential", bamboo_grove: "garden", rockery_hill: "garden", orchard: "residential", wilderness: "garden",
};
function archetypeOf(kind) { return ARCHETYPE[kind] || "commercial"; }

// 大院落（mansion 模式）正房内饰 preset，按 kind 取。
function mansionPreset(kind) {
  if (kind === "temple") return "temple_hall";
  if (kind === "palace" || kind === "courtyard_building") return "study_room";
  if (kind === "garden" || kind === "water_feature" || kind === "flower_garden" || kind === "path_garden") return "tea_house";
  if (kind === "village" || kind === "farm" || kind === "orchard") return "house_basic";
  return "house_bedroom_living"; // residential 等
}

// 每原型主建筑内饰 preset（复用 KIND_PRESET_POOL；确定性挑一）。
function pickPreset(kind, poolKey, salt) {
  const pool = KIND_PRESET_POOL[poolKey] || KIND_PRESET_POOL[kind] || KIND_PRESET_POOL.village;
  return pool[Math.floor(rnd(salt * 7 + 1, salt * 5 + 3, salt + 13) * pool.length) % pool.length];
}

/**
 * 沿 POI 铺设建筑群（聚落）。MUTATES `grid`（世界坐标刷 WALL/FLOOR/家具/STALL/PROP/LANDMARK）。
 *
 * @param {number[][]} grid  世界网格（world×world，world=n*blk）；按世界坐标就地修改。
 * @param {{ n:number, blk:number, seed:number, pois:Array<{id,x,y,kind,priority}>, roadMask:Set<number>, blocked:Set<number> }} opts
 *   roadMask/blocked 元素为 `y*world+x` 索引。roadMask=道路带（避开 + 门朝向参考）；blocked=地形/水阻挡。
 * @returns {{
 *   byTile: Record<string, { items:Array<{kind,x,y,w,h,tile,door?}>, anchors:Array<{id,type,x,y}> }>,  // 局部 tile 坐标
 *   buildings: Array<{ tileRow:number, tileCol:number, x:number, y:number, w:number, h:number }>          // 世界坐标
 * }}
 */
export function layClusters(grid, opts = {}) {
  const n = opts.n | 0, blk = opts.blk | 0;
  const world = n * blk;
  const seed = (opts.seed ?? 0) | 0;
  const pois = Array.isArray(opts.pois) ? opts.pois : [];
  const roadMask = opts.roadMask instanceof Set ? opts.roadMask : new Set();
  const blocked = opts.blocked instanceof Set ? opts.blocked : new Set();
  const mansion = !!opts.mansion; // 大宅模式：每院=带外墙的大院落（按等级定尺），门朝路。

  const byTile = {};
  const buildings = [];

  // 本次布局已占用的世界格（建筑/摊位/物件占地 + 门前预留），避免群内自交。
  const occupied = new Set();

  const inb = (x, y) => x >= 0 && y >= 0 && x < world && y < world;
  const wkey = (x, y) => y * world + x;
  const blockedAt = (x, y) => !inb(x, y) || roadMask.has(wkey(x, y)) || blocked.has(wkey(x, y)) || occupied.has(wkey(x, y));
  const stamp = (x, y, t) => { if (inb(x, y)) grid[y][x] = t; };

  const tileOf = (poi) => ({ tr: Math.floor(poi.y / blk), tc: Math.floor(poi.x / blk) });
  const ensureTile = (tr, tc) => { const k = `${tr},${tc}`; if (!byTile[k]) byTile[k] = { items: [], anchors: [] }; return byTile[k]; };

  // 把 world-bbox 标记为占用（含 border 外扩，建筑彼此/与摊位留缝 → 门前必有可走格）。
  const markOccupied = (wx, wy, w, h, border = 0) => {
    for (let yy = wy - border; yy < wy + h + border; yy++) for (let xx = wx - border; xx < wx + w + border; xx++) {
      if (inb(xx, yy)) occupied.add(wkey(xx, yy));
    }
  };
  // 某 world-bbox 是否可放（整块落在 [ox+m, ox+blk-m) 单 tile 内 + 不撞 road/blocked/occupied + border 留缝）。
  const canPlace = (wx, wy, w, h, ox, oy, m, border = 0) => {
    if (wx < ox + m || wy < oy + m || wx + w > ox + blk - m || wy + h > oy + blk - m) return false; // 单 tile 内
    for (let yy = wy - border; yy < wy + h + border; yy++) for (let xx = wx - border; xx < wx + w + border; xx++) {
      if (!inb(xx, yy)) return false;
      if (roadMask.has(wkey(xx, yy)) || blocked.has(wkey(xx, yy)) || occupied.has(wkey(xx, yy))) return false;
    }
    return true;
  };

  // 在 POI 周边、单 tile 内确定性找一处能放下 w×h 的左上角（世界坐标）。
  // 候选 = POI 四周环形偏移，按 hash 全序；首个可放者。失败返回 null（有界，绝不死循环）。
  const findSpot = (poi, w, h, ox, oy, m, salt, border = 0) => {
    const cands = [];
    for (let dy = -h - 6; dy <= 6; dy += 2) for (let dx = -w - 6; dx <= 6; dx += 2) {
      cands.push({ x: poi.x + dx, y: poi.y + dy });
    }
    cands.sort((a, b) => (rnd(a.x, a.y, salt) - rnd(b.x, b.y, salt)) || (a.y - b.y) || (a.x - b.x));
    for (const c of cands) if (canPlace(c.x, c.y, w, h, ox, oy, m, border)) return c;
    return null;
  };

  // 从门格朝四方向扫描，找最近 roadMask（将来即是路）的方向；都没有则朝 POI 落点反向（向格心）。
  const doorSideToNearestRoad = (wx, wy, w, h, ox, oy) => {
    const cx = wx + (w >> 1), cy = wy + (h >> 1);
    let best = null, bestDist = Infinity;
    for (const d of SIDES) {
      const [vx, vy] = DIRV[d];
      // 从建筑边缘外侧逐格扫，遇 road 记距离。
      const sx = d === "E" ? wx + w : d === "W" ? wx - 1 : cx;
      const sy = d === "S" ? wy + h : d === "N" ? wy - 1 : cy;
      for (let s = 0; s < blk; s++) {
        const px = sx + vx * s, py = sy + vy * s;
        if (!inb(px, py)) break;
        if (roadMask.has(wkey(px, py))) { if (s < bestDist) { bestDist = s; best = d; } break; }
      }
    }
    if (best) return best;
    // 无路可见 → 朝格心（hub）一侧。
    const hubx = ox + (blk >> 1), huby = oy + (blk >> 1);
    const ddx = hubx - cx, ddy = huby - cy;
    return Math.abs(ddx) >= Math.abs(ddy) ? (ddx >= 0 ? "E" : "W") : (ddy >= 0 ? "S" : "N");
  };

  // 门 rect（局部于 bbox，2 宽，DOOR_WIDTH）。
  const doorRect = (w, h, side) => {
    const DW = SCALE.DOOR_WIDTH;
    if (side === "N") return { x: (w >> 1) - 1, y: 0, w: DW, h: 1 };
    if (side === "S") return { x: (w >> 1) - 1, y: h - 1, w: DW, h: 1 };
    if (side === "W") return { x: 0, y: (h >> 1) - 1, w: 1, h: DW };
    return { x: w - 1, y: (h >> 1) - 1, w: 1, h: DW }; // E
  };

  // 把一栋「切顶建筑」刷进 grid（镜像 renderCellRich：WALL 边框 + FLOOR 内部 + 门 FLOOR + 家具 f.tile），
  // 复用 buildingSizeForPreset 定尺、placeInterior 摆内饰，并登记 item（局部 tile 坐标）+ buildings（世界坐标）。
  const stampBuilding = (poi, ox, oy, tr, tc, m, sizeClass, preset, salt, withInterior) => {
    const sz = buildingSizeForPreset(preset, sizeClass, salt);
    const w = sz.w, h = sz.h;
    const spot = findSpot(poi, w, h, ox, oy, m, salt, 1);
    if (!spot) return null;
    const wx = spot.x, wy = spot.y;
    const side = doorSideToNearestRoad(wx, wy, w, h, ox, oy);
    const door = doorRect(w, h, side);

    // 内饰（复用 placeInterior；失败则退化为空房 = 仍是实用建筑）。
    let furniture = [];
    let interiorOk = false;
    if (withInterior) {
      const r = placeInterior(preset, { x: wx, y: wy, w, h, sizeClass }, side, salt * 31 + 7);
      if (r.ok) { furniture = r.placements; interiorOk = true; }
    }

    // —— 刷 grid（世界坐标）——
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
      const border = xx === 0 || yy === 0 || xx === w - 1 || yy === h - 1;
      stamp(ox + (wx - ox) + xx, oy + (wy - oy) + yy, border ? T.WALL : T.FLOOR);
    }
    for (let yy = 0; yy < door.h; yy++) for (let xx = 0; xx < door.w; xx++) stamp(wx + door.x + xx, wy + door.y + yy, T.FLOOR);
    for (const f of furniture) { const fw = f.w || 1, fh = f.h || 1; for (let fy = 0; fy < fh; fy++) for (let fx = 0; fx < fw; fx++) stamp(wx + f.x + fx, wy + f.y + fy, f.tile); }

    // 门外短引路（FLOOR 链接，保证入口可达）。
    const [vx, vy] = DIRV[side];
    const dfx = wx + door.x + (side === "E" ? door.w - 1 : 0) + vx; // 门外第一格
    const dfy = wy + door.y + (side === "S" ? door.h - 1 : 0) + vy;
    for (let s = 0; s < SCALE.OUTSIDE_CLEAR; s++) {
      const lx = dfx + vx * s, ly = dfy + vy * s;
      if (inb(lx, ly) && !blocked.has(wkey(lx, ly))) { if (!roadMask.has(wkey(lx, ly)) && grid[ly][lx] !== T.WALL) stamp(lx, ly, T.FLOOR); }
    }

    markOccupied(wx, wy, w, h, 1);

    const tile = ensureTile(tr, tc);
    // item：局部 tile 坐标（减去 tile 原点）。door 局部于 item。
    const lx0 = wx - ox, ly0 = wy - oy;
    const localDoor = { x: door.x, y: door.y, w: door.w, h: door.h };
    tile.items.push({ kind: "building", x: lx0, y: ly0, w, h, tile: T.FLOOR, door: localDoor });
    // 锚点：门外一格（局部）。
    const aType = interiorOk ? "shop" : "enter";
    tile.anchors.push({ id: `${poi.id}-b${tile.items.length}`, type: aType, x: dfx - ox, y: dfy - oy });
    buildings.push({ tileRow: tr, tileCol: tc, x: wx, y: wy, w, h });
    return { wx, wy, w, h, side, door, interiorOk };
  };

  // 一个 STALL（3×2，可走）。沿正面铺开。
  const stampStall = (poi, ox, oy, tr, tc, m, salt) => {
    const w = 3, h = 2;
    const spot = findSpot(poi, w, h, ox, oy, m, salt, 1);
    if (!spot) return null;
    const { x: wx, y: wy } = spot;
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) stamp(wx + xx, wy + yy, T.STALL);
    markOccupied(wx, wy, w, h, 0);
    const tile = ensureTile(tr, tc);
    tile.items.push({ kind: "stall", x: wx - ox, y: wy - oy, w, h, tile: T.STALL });
    tile.anchors.push({ id: `${poi.id}-st${tile.items.length}`, type: "shop", x: wx - ox + 1, y: wy - oy + 1 });
    return spot;
  };

  // 一簇 PROP（1×1 阻挡，crate/桶/货）。
  const stampProp = (poi, ox, oy, tr, tc, m, salt) => {
    const spot = findSpot(poi, 1, 1, ox, oy, m, salt, 0);
    if (!spot) return null;
    const { x: wx, y: wy } = spot;
    stamp(wx, wy, T.PROP);
    markOccupied(wx, wy, 1, 1, 0);
    const tile = ensureTile(tr, tc);
    tile.items.push({ kind: "prop", x: wx - ox, y: wy - oy, w: 1, h: 1, tile: T.PROP });
    return spot;
  };

  // 一个 LANDMARK（井/碑/像，3×3 阻挡）。
  const stampLandmark = (poi, ox, oy, tr, tc, m, salt) => {
    const w = 3, h = 3;
    const spot = findSpot(poi, w, h, ox, oy, m, salt, 0);
    if (!spot) return null;
    const { x: wx, y: wy } = spot;
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) stamp(wx + xx, wy + yy, T.LANDMARK);
    markOccupied(wx, wy, w, h, 0);
    const tile = ensureTile(tr, tc);
    tile.items.push({ kind: "landmark", x: wx - ox, y: wy - oy, w, h, tile: T.LANDMARK });
    tile.anchors.push({ id: `${poi.id}-lm${tile.items.length}`, type: "inspect", x: wx - ox + 1, y: Math.min(blk - 1, wy - oy + h) });
    return spot;
  };

  // 软陈设（FURNITURE_SOFT，可走长凳/坐垫，2×2）。
  const stampSoft = (poi, ox, oy, tr, tc, m, salt) => {
    const w = 2, h = 1;
    const spot = findSpot(poi, w, h, ox, oy, m, salt, 0);
    if (!spot) return null;
    const { x: wx, y: wy } = spot;
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) stamp(wx + xx, wy + yy, T.FURNITURE_SOFT);
    markOccupied(wx, wy, w, h, 0);
    const tile = ensureTile(tr, tc);
    tile.items.push({ kind: "bench", x: wx - ox, y: wy - oy, w, h, tile: T.FURNITURE_SOFT });
    return spot;
  };

  // 四合院（复用 buildCompound；多间房围天井连成一座大院，占多格、单 tile 内）。
  const stampCompound = (poi, ox, oy, tr, tc, m, preset, salt) => {
    const cw = 24, ch = 22;
    const spot = findSpot(poi, cw, ch, ox, oy, m, salt, 1);
    if (!spot) return null;
    const { x: wx, y: wy } = spot;
    const compCx = wx + (cw >> 1), compCy = wy + (ch >> 1);
    const hubx = ox + (blk >> 1), huby = oy + (blk >> 1);
    const gdx = hubx - compCx, gdy = huby - compCy;
    const gateSide = Math.abs(gdx) >= Math.abs(gdy) ? (gdx >= 0 ? "E" : "W") : (gdy >= 0 ? "S" : "N");
    const comp = buildCompound(cw, ch, gateSide, preset, salt * 31 + 3);
    if (!comp.ok) return null;
    for (const s of comp.stamps) stamp(wx + s.x, wy + s.y, s.tile);
    markOccupied(wx, wy, cw, ch, 1);
    const tile = ensureTile(tr, tc);
    tile.items.push({ kind: "compound", x: wx - ox, y: wy - oy, w: cw, h: ch, tile: T.FLOOR, door: { x: comp.gate.x, y: comp.gate.y, w: SCALE.DOOR_WIDTH, h: 1 } });
    for (let i = 0; i < comp.anchors.length; i++) { const a = comp.anchors[i]; tile.anchors.push({ id: `${poi.id}-c${i}`, type: a.type, x: wx - ox + a.x, y: wy - oy + a.y }); }
    // 引路：宅门外一格 FLOOR。
    const [gvx, gvy] = DIRV[gateSide];
    const gfx = wx + comp.gate.x + gvx, gfy = wy + comp.gate.y + gvy;
    if (inb(gfx, gfy) && !blocked.has(wkey(gfx, gfy)) && !roadMask.has(wkey(gfx, gfy)) && grid[gfy][gfx] !== T.WALL) stamp(gfx, gfy, T.FLOOR);
    return spot;
  };

  // 大院落（mansion）：按等级定尺的带外墙院落（正房/厢房/倒座+天井），门朝最近道路；放不下则逐级缩小。
  const stampMansionCompound = (poi, ox, oy, tr, tc, m, preset, salt, rank) => {
    const TABLE = { super: [38, 34], big: [30, 26], mid: [22, 18] };
    const seq = rank === "super" ? ["super", "big", "mid"] : rank === "big" ? ["big", "mid"] : ["mid"];
    for (const rk of seq) {
      const [cw, ch] = TABLE[rk];
      const spot = findSpot(poi, cw, ch, ox, oy, m, salt, 1);
      if (!spot) continue;
      const { x: wx, y: wy } = spot;
      const gateSide = doorSideToNearestRoad(wx, wy, cw, ch, ox, oy);
      const comp = buildCompound(cw, ch, gateSide, preset, salt * 31 + 3);
      if (!comp.ok) continue;
      for (const s of comp.stamps) stamp(wx + s.x, wy + s.y, s.tile);
      markOccupied(wx, wy, cw, ch, 1);
      const tile = ensureTile(tr, tc);
      tile.items.push({ kind: "compound", x: wx - ox, y: wy - oy, w: cw, h: ch, tile: T.FLOOR, door: { x: comp.gate.x, y: comp.gate.y, w: SCALE.DOOR_WIDTH, h: 1 } });
      for (let i = 0; i < comp.anchors.length; i++) { const a = comp.anchors[i]; tile.anchors.push({ id: `${poi.id}-c${i}`, type: a.type, x: wx - ox + a.x, y: wy - oy + a.y }); }
      // 宅门外引路：朝路碰几格 FLOOR（确保大门接到道路网）。
      const [gvx, gvy] = DIRV[gateSide];
      for (let s2 = 1; s2 <= SCALE.OUTSIDE_CLEAR + 3; s2++) {
        const gfx = wx + comp.gate.x + gvx * s2, gfy = wy + comp.gate.y + gvy * s2;
        if (inb(gfx, gfy) && !blocked.has(wkey(gfx, gfy)) && grid[gfy][gfx] !== T.WALL && !roadMask.has(wkey(gfx, gfy))) stamp(gfx, gfy, T.FLOOR);
      }
      buildings.push({ tileRow: tr, tileCol: tc, x: wx, y: wy, w: cw, h: ch });
      return { wx, wy, w: cw, h: ch };
    }
    return null;
  };

  // —— 主循环：每个 POI 长出一片聚落 ——
  for (let pi = 0; pi < pois.length; pi++) {
    const poi = pois[pi];
    if (!poi || poi.x == null || poi.y == null) continue;
    const { tr, tc } = tileOf(poi);
    if (tr < 0 || tc < 0 || tr >= n || tc >= n) continue;
    const ox = tc * blk, oy = tr * blk;
    const m = 2; // tile 内边距
    const arch = archetypeOf(poi.kind);
    const baseSalt = seed * 1009 + pi * 131 + 17;
    ensureTile(tr, tc); // 即便全部失败，至少建立 tile 条目

    // —— 大宅模式：每院 = 带外墙大院落（按 priority 定档），门朝路；商业/码头仍走原型聚落。——
    if (mansion && arch !== "commercial" && arch !== "dock") {
      // 等级：core→超大；hub 或 palace(荣/宁国府等大宅)→大；其余→中。
      const rank = poi.priority === 3 ? "super" : (poi.priority === 2 || poi.kind === "palace") ? "big" : "mid";
      const preset = mansionPreset(poi.kind);
      const r = stampMansionCompound(poi, ox, oy, tr, tc, m, preset, baseSalt + 1, rank);
      if (!r) stampBuilding(poi, ox, oy, tr, tc, m, "large", preset, baseSalt + 1, true); // 兜底：大单栋
      if (poi.priority === 3) stampLandmark(poi, ox, oy, tr, tc, m, baseSalt + 5); // 牌坊/碑
      if (arch === "garden") for (let i = 0; i < 2; i++) stampSoft(poi, ox, oy, tr, tc, m, baseSalt + 60 + i);
      const nProp = pickCount([2, 4], tr, tc, baseSalt + 8);
      for (let i = 0; i < nProp; i++) stampProp(poi, ox, oy, tr, tc, m, baseSalt + 80 + i);
      continue;
    }

    // core POI（priority 3）：保持广场开阔——只一座地标 + 少量正面摊位/物件，不填满。
    if (poi.priority === 3) {
      stampLandmark(poi, ox, oy, tr, tc, m, baseSalt + 1);
      const nLight = pickCount([1, 2], tr, tc, baseSalt + 2);
      for (let i = 0; i < nLight; i++) stampStall(poi, ox, oy, tr, tc, m, baseSalt + 10 + i);
      for (let i = 0; i < 2; i++) stampProp(poi, ox, oy, tr, tc, m, baseSalt + 30 + i);
      continue;
    }

    if (arch === "commercial") {
      // 1 主店（内饰）+ 2-4 STALL 正面（小占地，先于副店摆 → 商业聚落必有摊位）+ 1-3 副店 + 几个 PROP。
      const mainPreset = pickPreset(poi.kind, "commercial", baseSalt + 1);
      stampBuilding(poi, ox, oy, tr, tc, m, "large", mainPreset, baseSalt + 1, true);
      const nStall = pickCount([2, 4], tr, tc, baseSalt + 3);
      for (let i = 0; i < nStall; i++) stampStall(poi, ox, oy, tr, tc, m, baseSalt + 60 + i);
      const nMinor = pickCount([1, 3], tr, tc, baseSalt + 2);
      for (let i = 0; i < nMinor; i++) {
        const p = pickPreset(poi.kind, "commercial", baseSalt + 40 + i);
        stampBuilding(poi, ox, oy, tr, tc, m, "small", p, baseSalt + 40 + i, i === 0);
      }
      const nProp = pickCount([2, 4], tr, tc, baseSalt + 4);
      for (let i = 0; i < nProp; i++) stampProp(poi, ox, oy, tr, tc, m, baseSalt + 80 + i);
    } else if (arch === "residential") {
      // 2-3 民居 + 可选共享院落（buildCompound）+ 井（LANDMARK/PROP）。
      const nHouse = pickCount([2, 3], tr, tc, baseSalt + 2);
      let interiors = 0;
      for (let i = 0; i < nHouse; i++) {
        const p = pickPreset(poi.kind, "residential", baseSalt + 40 + i);
        const wantInt = interiors < 1; // 至少一户可见内饰
        const r = stampBuilding(poi, ox, oy, tr, tc, m, i === 0 ? "medium" : "small", p, baseSalt + 40 + i, wantInt);
        if (r && r.interiorOk) interiors++;
      }
      if (rnd(tr * 7 + 1, tc * 5 + 2, baseSalt + 5) < 0.5) {
        const cp = pickPreset(poi.kind, "residential", baseSalt + 6);
        stampCompound(poi, ox, oy, tr, tc, m, cp, baseSalt + 6);
      }
      stampLandmark(poi, ox, oy, tr, tc, m, baseSalt + 7); // 井/碑
      const nProp = pickCount([2, 3], tr, tc, baseSalt + 8);
      for (let i = 0; i < nProp; i++) stampProp(poi, ox, oy, tr, tc, m, baseSalt + 80 + i);
    } else if (arch === "workshop") {
      // 主工坊（blacksmith 内饰）+ 材料 PROP。
      stampBuilding(poi, ox, oy, tr, tc, m, "large", "blacksmith", baseSalt + 1, true);
      const nMinor = pickCount([0, 1], tr, tc, baseSalt + 2);
      for (let i = 0; i < nMinor; i++) stampBuilding(poi, ox, oy, tr, tc, m, "small", "warehouse", baseSalt + 40 + i, false);
      const nProp = pickCount([3, 6], tr, tc, baseSalt + 3);
      for (let i = 0; i < nProp; i++) stampProp(poi, ox, oy, tr, tc, m, baseSalt + 80 + i);
    } else if (arch === "dock") {
      // 仓库（warehouse 内饰）+ STALL/PROP 货物。
      stampBuilding(poi, ox, oy, tr, tc, m, "large", "warehouse", baseSalt + 1, true);
      const nStall = pickCount([1, 3], tr, tc, baseSalt + 2);
      for (let i = 0; i < nStall; i++) stampStall(poi, ox, oy, tr, tc, m, baseSalt + 60 + i);
      const nProp = pickCount([4, 7], tr, tc, baseSalt + 3);
      for (let i = 0; i < nProp; i++) stampProp(poi, ox, oy, tr, tc, m, baseSalt + 80 + i);
    } else if (arch === "garden") {
      // 亭台结构（tea_house 小内饰）+ 长凳(FURNITURE_SOFT)。花圃由地形已铺。
      stampBuilding(poi, ox, oy, tr, tc, m, "small", "tea_house", baseSalt + 1, true);
      const nBench = pickCount([2, 4], tr, tc, baseSalt + 2);
      for (let i = 0; i < nBench; i++) stampSoft(poi, ox, oy, tr, tc, m, baseSalt + 60 + i);
      const nProp = pickCount([0, 2], tr, tc, baseSalt + 3);
      for (let i = 0; i < nProp; i++) stampProp(poi, ox, oy, tr, tc, m, baseSalt + 80 + i);
    } else { // notable（temple/palace）：单座显赫建筑（内饰）+ 少量物件。
      const preset = poi.kind === "palace" || poi.kind === "courtyard_building" ? "study_room" : "temple_hall";
      stampBuilding(poi, ox, oy, tr, tc, m, "large", preset, baseSalt + 1, true);
      const nProp = pickCount([1, 3], tr, tc, baseSalt + 3);
      for (let i = 0; i < nProp; i++) stampProp(poi, ox, oy, tr, tc, m, baseSalt + 80 + i);
    }
  }

  return { byTile, buildings };
}

export default { layClusters };
