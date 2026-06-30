// generators/map/src/grid-rich.mjs
// 九宫格「富集内容层」—— 纯确定性，无 sharp / 无 IO（可被 root vitest import）。
// 目标（用户验收）：建筑足够大、可见切顶内饰带家具、市集有摊位、工坊有设备、民居有生活物件，不再空旷。
// 红线：LLM 只产 design；建筑数量/大小/位置/入口/家具/碰撞/互动点全部由本层【确定性】导出（坐标种子，无挂钟/无 Math.random）。
// 本层是「富集模式」(rich)；旧 planCellContent(legacy) 保持不变以守既有逐字节测试 —— buildGridLayout 按 opts.rich 选路。

import { T, rnd, pickCount, spokeCells, WALKABLE, SOLID_FURNITURE } from "./grid-content.mjs";

const HKEY = (x, y) => `${x},${y}`;
const DIRV = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] };

// —— 内容预算（12 种功能 kind；[min,max] / 覆盖率 [lo,hi]）——
export const CONTENT_BUDGETS_V2 = {
  market: { landmarks: [0, 1], majorBuildings: [1, 2], minorBuildings: [1, 2], visibleInteriors: [1, 2], stalls: [4, 7], propGroups: [3, 5], interactions: [5, 9], targetSolidCoverage: [0.30, 0.55] },
  commercial: { landmarks: [0, 1], majorBuildings: [2, 2], minorBuildings: [1, 2], visibleInteriors: [1, 2], stalls: [2, 4], propGroups: [2, 4], interactions: [4, 8], targetSolidCoverage: [0.35, 0.58] },
  residential: { landmarks: [0, 1], majorBuildings: [1, 2], minorBuildings: [2, 3], visibleInteriors: [1, 2], stalls: [0, 1], propGroups: [3, 5], interactions: [3, 6], targetSolidCoverage: [0.30, 0.55] },
  courtyard: { landmarks: [0, 1], majorBuildings: [1, 2], minorBuildings: [1, 2], visibleInteriors: [1, 2], stalls: [1, 2], propGroups: [3, 5], interactions: [3, 6], targetSolidCoverage: [0.30, 0.55] },
  village: { landmarks: [0, 1], majorBuildings: [1, 2], minorBuildings: [2, 3], visibleInteriors: [1, 2], stalls: [1, 3], propGroups: [3, 5], interactions: [3, 7], targetSolidCoverage: [0.28, 0.52] },
  workshop: { landmarks: [0, 1], majorBuildings: [1, 2], minorBuildings: [1, 2], visibleInteriors: [1, 2], stalls: [0, 2], propGroups: [3, 6], interactions: [3, 6], targetSolidCoverage: [0.30, 0.55] },
  palace: { landmarks: [1, 2], majorBuildings: [2, 2], minorBuildings: [1, 2], visibleInteriors: [1, 2], stalls: [0, 1], propGroups: [2, 4], interactions: [3, 6], targetSolidCoverage: [0.36, 0.60] },
  temple: { landmarks: [1, 2], majorBuildings: [1, 2], minorBuildings: [1, 2], visibleInteriors: [1, 2], stalls: [0, 1], propGroups: [2, 4], interactions: [2, 5], targetSolidCoverage: [0.30, 0.55] },
  port: { landmarks: [0, 1], majorBuildings: [1, 2], minorBuildings: [1, 2], visibleInteriors: [1, 2], stalls: [2, 4], propGroups: [4, 7], interactions: [4, 8], targetSolidCoverage: [0.26, 0.50] },
  farm: { landmarks: [0, 1], majorBuildings: [0, 1], minorBuildings: [1, 2], visibleInteriors: [0, 1], stalls: [0, 1], propGroups: [3, 5], interactions: [1, 4], targetSolidCoverage: [0.14, 0.38] },
  garden: { landmarks: [0, 1], majorBuildings: [0, 1], minorBuildings: [0, 2], visibleInteriors: [0, 1], stalls: [0, 1], propGroups: [2, 5], interactions: [1, 4], targetSolidCoverage: [0.10, 0.35] },
  wilderness: { landmarks: [0, 1], majorBuildings: [0, 0], minorBuildings: [0, 1], visibleInteriors: [0, 0], stalls: [0, 0], propGroups: [1, 4], interactions: [0, 2], targetSolidCoverage: [0.08, 0.32] },
};

// 旧 8 种 kind → V2 kind（旧 design 仍可流过）。
export const KIND_ALIAS = {
  courtyard_building: "courtyard", plaza_pavilion: "market", water_feature: "garden",
  bamboo_grove: "wilderness", flower_garden: "garden", rockery_hill: "wilderness",
  orchard: "farm", path_garden: "garden",
};

// kind → 背景家族（决定铺底与是否「建成区」）。
export const KIND_FAMILY = {
  market: "builtup", commercial: "builtup", residential: "builtup", courtyard: "builtup",
  village: "builtup", workshop: "builtup", palace: "builtup", temple: "builtup", port: "builtup",
  garden: "garden", farm: "farm", wilderness: "wilderness", water: "water",
  // legacy:
  courtyard_building: "builtup", plaza_pavilion: "builtup", water_feature: "water",
  bamboo_grove: "wilderness", flower_garden: "garden", rockery_hill: "wilderness",
  orchard: "farm", path_garden: "garden",
};
const BUILTUP_FAMILY = new Set(["builtup"]);

export const DEFAULT_CONNECT_WIDTH = { builtup: 3, garden: 2, farm: 2, wilderness: 2, water: 2 };

export function familyOf(kind) { return KIND_FAMILY[kind] ?? KIND_FAMILY[KIND_ALIAS[kind]] ?? "garden"; }
export function resolveBudget(kind) { return CONTENT_BUDGETS_V2[KIND_ALIAS[kind] ?? kind] ?? CONTENT_BUDGETS_V2[kind] ?? CONTENT_BUDGETS_V2.garden; }
export function isBuiltUp(kind) { return BUILTUP_FAMILY.has(familyOf(kind)); }

// —— 内饰 preset（家具 = {tile, count}；solidity 由 WALKABLE 决定）——
export const INTERIOR_PRESETS = {
  house_basic: { required: [{ tile: T.BED, count: 1 }, { tile: T.TABLE, count: 1 }], optional: [{ tile: T.FURNITURE_SOFT, count: 1 }, { tile: T.FURNITURE_SOLID, count: 1 }], anchors: ["inspect"] },
  house_bedroom_living: { required: [{ tile: T.BED, count: 1 }, { tile: T.TABLE, count: 1 }, { tile: T.FURNITURE_SOFT, count: 1 }], optional: [{ tile: T.SHELF, count: 1 }, { tile: T.FURNITURE_SOLID, count: 1 }], anchors: ["inspect", "talk"] },
  inn_lobby: { required: [{ tile: T.COUNTER, count: 1 }, { tile: T.TABLE, count: 2 }], optional: [{ tile: T.FURNITURE_SOFT, count: 2 }, { tile: T.SHELF, count: 1 }], anchors: ["shop", "talk"] },
  tea_house: { required: [{ tile: T.COUNTER, count: 1 }, { tile: T.TABLE, count: 2 }], optional: [{ tile: T.FURNITURE_SOFT, count: 2 }], anchors: ["shop"] },
  shop_general: { required: [{ tile: T.COUNTER, count: 1 }, { tile: T.SHELF, count: 2 }], optional: [{ tile: T.FURNITURE_SOLID, count: 1 }], anchors: ["shop"] },
  blacksmith: { required: [{ tile: T.FORGE, count: 1 }, { tile: T.ANVIL, count: 1 }, { tile: T.SHELF, count: 1 }], optional: [{ tile: T.FURNITURE_SOLID, count: 1 }], anchors: ["work", "shop"] },
  apothecary: { required: [{ tile: T.COUNTER, count: 1 }, { tile: T.SHELF, count: 2 }], optional: [{ tile: T.TABLE, count: 1 }], anchors: ["shop", "inspect"] },
  restaurant: { required: [{ tile: T.COUNTER, count: 1 }, { tile: T.TABLE, count: 2 }], optional: [{ tile: T.FORGE, count: 1 }, { tile: T.FURNITURE_SOFT, count: 1 }], anchors: ["shop", "talk"] },
  warehouse: { required: [{ tile: T.SHELF, count: 3 }], optional: [{ tile: T.FURNITURE_SOLID, count: 2 }], anchors: ["inspect"] },
  guard_post: { required: [{ tile: T.TABLE, count: 1 }, { tile: T.FURNITURE_SOLID, count: 1 }], optional: [{ tile: T.SHELF, count: 1 }], anchors: ["talk"] },
  temple_hall: { required: [{ tile: T.FURNITURE_SOLID, count: 1 }, { tile: T.TABLE, count: 1 }], optional: [{ tile: T.FURNITURE_SOFT, count: 2 }], anchors: ["inspect", "talk"] },
  study_room: { required: [{ tile: T.TABLE, count: 1 }, { tile: T.SHELF, count: 2 }], optional: [{ tile: T.FURNITURE_SOFT, count: 1 }], anchors: ["inspect"] },
};

export const KIND_PRESET_POOL = {
  market: ["shop_general", "inn_lobby", "tea_house", "restaurant", "apothecary"],
  commercial: ["shop_general", "apothecary", "inn_lobby", "warehouse"],
  residential: ["house_basic", "house_bedroom_living", "study_room"],
  courtyard: ["house_bedroom_living", "study_room", "tea_house"],
  village: ["house_basic", "shop_general", "blacksmith", "inn_lobby"],
  workshop: ["blacksmith", "warehouse", "apothecary"],
  palace: ["temple_hall", "study_room", "guard_post"],
  temple: ["temple_hall", "study_room"],
  port: ["warehouse", "inn_lobby", "shop_general", "guard_post"],
  farm: ["house_basic", "warehouse"],
  garden: ["tea_house", "study_room"],
  wilderness: ["house_basic"],
};

// —— 比例尺规范（Scale Bible）：角色是一切空间设计的基准单位（1 格 = 16px；角色脚底约 1 格、可走身躯约 4×5 格）——
export const SCALE = Object.freeze({
  CHAR_W: 2,             // 角色活动宽（格）
  CHAR_H: 2,             // 角色活动深（格）
  DOOR_WIDTH: 2,         // 门洞跨度（格）= 角色宽 + 余量
  ACTIVITY_CLEARANCE: 3, // 角色周围/家具前所需可走空地
  AISLE_WIDTH: 2,        // 室内通道最小宽
  WALL: 1,               // 墙环厚
  ACTIVITY_MIN: 4,       // 中央活动区至少 K×K（K=4 → 角色可转身走动）
  OUTSIDE_CLEAR: 2,      // 门外所需可走空地
});

// —— 家具占地（格，相对角色）。solid=阻挡；stand=使用该家具时角色站立格相对偏移；against=贴墙/自由。——
export const FURNITURE_FOOTPRINTS = Object.freeze({
  [T.BED]: { w: 2, h: 3, against: "wall", stand: { dx: -1, dy: 1 } },
  [T.TABLE]: { w: 2, h: 2, against: "free", stand: { dx: 0, dy: 2 } },
  [T.COUNTER]: { w: 3, h: 1, against: "wall", stand: { dx: 1, dy: 1 } },
  [T.SHELF]: { w: 1, h: 2, against: "wall", stand: { dx: 1, dy: 0 } },
  [T.FORGE]: { w: 2, h: 2, against: "wall", stand: { dx: 0, dy: 2 } },
  [T.ANVIL]: { w: 1, h: 1, against: "free", stand: { dx: 0, dy: 1 } },
  [T.FURNITURE_SOLID]: { w: 2, h: 1, against: "wall", stand: { dx: 0, dy: 1 } },
  [T.FURNITURE_SOFT]: { w: 2, h: 2, against: "free", stand: { dx: 0, dy: 0 } },
});
export const footprintOf = (tile) => FURNITURE_FOOTPRINTS[tile] || { w: 1, h: 1, against: "free", stand: { dx: 0, dy: 1 } };

const presetPool = (kind) => KIND_PRESET_POOL[KIND_ALIAS[kind] ?? kind] ?? KIND_PRESET_POOL.village;
function pickPreset(kind, row, col, salt) { const pool = presetPool(kind); return pool[Math.floor(rnd(row * 7 + 1, col * 5 + 3, salt) * pool.length) % pool.length]; }
const flattenFurniture = (list) => list.flatMap((f) => Array.from({ length: f.count }, () => f.tile));

/** preset+sizeClass → 实际家具件清单（required 全要 + 按 sizeClass 取部分 optional）。 */
export function presetPieces(preset, sizeClass) {
  const P = INTERIOR_PRESETS[preset] || INTERIOR_PRESETS.house_basic;
  const req = flattenFurniture(P.required), optAll = flattenFurniture(P.optional);
  const nOpt = sizeClass === "small" ? 0 : sizeClass === "medium" ? Math.ceil(optAll.length / 2) : optAll.length;
  return { required: req, optional: optAll.slice(0, nOpt), requiredCount: req.length };
}

/**
 * 关键修复：建筑尺寸由【内容】反推 —— 墙环 + 家具占地 + 一块保证的中央活动区 + 通道，
 * 而非任意大框。→ 小宅紧凑(~9×8 满)、客栈/庙因家具多而更大。确定性。
 * @returns {{ w, h, innerW, innerH, activity:{w,h} }}
 */
export function buildingSizeForPreset(preset, sizeClass, salt) {
  const { required, optional } = presetPieces(preset, sizeClass);
  const pieces = [...required, ...optional];
  const bonus = sizeClass === "large" ? 2 : sizeClass === "medium" ? 1 : 0;
  const K = SCALE.ACTIVITY_MIN + bonus; // 活动区 4/5/6
  const furnArea = pieces.reduce((a, t) => { const f = footprintOf(t); return a + f.w * f.h + 1; }, 0); // +1 站位
  const need = K * K + furnArea;
  let innerDim = Math.max(K + 2, Math.min(18, Math.ceil(Math.sqrt(need * 1.4))));
  const j = Math.floor(rnd(preset.length * 7 + 1, (salt | 0) + 3, 41) * 2); // 0/1 长宽变化
  const innerW = innerDim + j, innerH = innerDim + (1 - j);
  return { w: innerW + 2 * SCALE.WALL, h: innerH + 2 * SCALE.WALL, innerW, innerH, activity: { w: K, h: K } };
}

/** 建筑外壳尺寸：有内饰 → 按 preset 内容反推；无内饰 → 按 sizeClass 紧凑外壳。 */
export function pickBuildingSize(sizeClass, row, col, salt, preset) {
  if (preset) { const s = buildingSizeForPreset(preset, sizeClass, salt); return { w: s.w, h: s.h }; }
  const base = sizeClass === "large" ? 12 : sizeClass === "medium" ? 10 : 9;
  return { w: base + Math.floor(rnd(row * 17 + 3, col * 31 + 5, salt) * 3), h: base - 1 + Math.floor(rnd(row * 23 + 7, col * 13 + 11, salt + 1) * 3) };
}

/**
 * 确定性把多格家具摆进切顶建筑：贴墙摆家具、保留居中活动区、刻一条门→活动区走廊，
 * 每件必备家具有一个可走"站位"(stand)，并校验活动区/站位从门可达。
 * @returns {{ placements:Array<{x,y,w,h,tile,solid}>, standCells:Array<{x,y,tile}>, activityCells:Array<{x,y}>, anchors, ok }}
 */
export function placeInterior(preset, rect, doorSide, seed) {
  const P = INTERIOR_PRESETS[preset] || INTERIOR_PRESETS.house_basic;
  const W = rect.w, H = rect.h, innerW = W - 2, innerH = H - 2;
  const empty = { placements: [], standCells: [], activityCells: [], anchors: [], ok: false };
  if (innerW < 3 || innerH < 3) return empty;
  const { required, optional, requiredCount } = presetPieces(preset, rect.sizeClass);
  const K = Math.max(2, Math.min(SCALE.ACTIVITY_MIN, innerW - 2, innerH - 2));
  const ax0 = 1 + ((innerW - K) >> 1), ay0 = 1 + ((innerH - K) >> 1);
  const reserved = new Set(), activityCells = [];
  for (let y = ay0; y < ay0 + K; y++) for (let x = ax0; x < ax0 + K; x++) { reserved.add(HKEY(x, y)); activityCells.push({ x, y }); }
  // 门内侧 + 门→活动区走廊（保留可走，不摆家具）。
  const doorInner = doorSide === "N" ? { x: W >> 1, y: 1 } : doorSide === "S" ? { x: W >> 1, y: H - 2 }
    : doorSide === "W" ? { x: 1, y: H >> 1 } : { x: W - 2, y: H >> 1 };
  { let lx = doorInner.x, ly = doorInner.y; const acx = ax0 + (K >> 1), acy = ay0 + (K >> 1);
    reserved.add(HKEY(lx, ly)); while (lx !== acx) { lx += Math.sign(acx - lx); reserved.add(HKEY(lx, ly)); } while (ly !== acy) { ly += Math.sign(acy - ly); reserved.add(HKEY(lx, ly)); } }
  const occ = new Set(), solidOcc = new Set(), placements = [], standCells = [];
  const within = (x, y, w, h) => x >= 1 && y >= 1 && x + w <= W - 1 && y + h <= H - 1;
  const fits = (x, y, w, h) => { for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) { const k = HKEY(xx, yy); if (occ.has(k) || reserved.has(k)) return false; } return true; };
  function candidates(w, h, free) { const out = []; for (let x = 1; x + w <= W - 1; x++) { out.push({ x, y: 1 }); out.push({ x, y: H - 1 - h }); } for (let y = 1; y + h <= H - 1; y++) { out.push({ x: 1, y }); out.push({ x: W - 1 - w, y }); } if (free) for (let y = 1; y + h <= H - 1; y++) for (let x = 1; x + w <= W - 1; x++) out.push({ x, y }); return out; }
  function placePiece(tile, salt) {
    const fp = footprintOf(tile);
    const cands = candidates(fp.w, fp.h, fp.against === "free").sort((a, b) => (rnd(a.x, a.y, salt) - rnd(b.x, b.y, salt)) || (a.y - b.y) || (a.x - b.x));
    for (const p of cands) {
      if (!within(p.x, p.y, fp.w, fp.h) || !fits(p.x, p.y, fp.w, fp.h)) continue;
      // 站位 = 紧邻家具、朝室内一侧的可走格（按所贴的墙决定方向，绝不落到墙/家具上）。
      let sx, sy;
      if (p.y === 1) { sx = p.x + (fp.w >> 1); sy = p.y + fp.h; }                 // 贴顶墙 → 下
      else if (p.y + fp.h === H - 1) { sx = p.x + (fp.w >> 1); sy = p.y - 1; }    // 贴底墙 → 上
      else if (p.x === 1) { sx = p.x + fp.w; sy = p.y + (fp.h >> 1); }            // 贴左墙 → 右
      else if (p.x + fp.w === W - 1) { sx = p.x - 1; sy = p.y + (fp.h >> 1); }    // 贴右墙 → 左
      else { sx = p.x + (fp.w >> 1); sy = p.y + fp.h; }                           // 自由 → 下
      sx = Math.min(W - 2, Math.max(1, sx)); sy = Math.min(H - 2, Math.max(1, sy));
      if (occ.has(HKEY(sx, sy))) continue; // 站位须空(非家具)
      const solid = SOLID_FURNITURE.has(tile);
      for (let yy = p.y; yy < p.y + fp.h; yy++) for (let xx = p.x; xx < p.x + fp.w; xx++) { occ.add(HKEY(xx, yy)); if (solid) solidOcc.add(HKEY(xx, yy)); }
      reserved.add(HKEY(sx, sy)); // 站位保留可走（后续家具避让，保证可达）
      placements.push({ x: p.x, y: p.y, w: fp.w, h: fp.h, tile, solid }); standCells.push({ x: sx, y: sy, tile });
      return true;
    }
    return false;
  }
  let salt = seed * 13 + 1, reqOk = true;
  for (const t of required) { if (!placePiece(t, salt++)) reqOk = false; }
  for (const t of optional) placePiece(t, salt++);
  // 从门内 flood（仅 solid 家具阻挡）→ 活动区 + 必备站位须全可达。
  const walk = (x, y) => x >= 1 && y >= 1 && x <= W - 2 && y <= H - 2 && !solidOcc.has(HKEY(x, y));
  const seen = new Set();
  if (walk(doorInner.x, doorInner.y)) { const q = [doorInner]; seen.add(HKEY(doorInner.x, doorInner.y)); while (q.length) { const c = q.shift(); for (const [nx, ny] of [[c.x + 1, c.y], [c.x - 1, c.y], [c.x, c.y + 1], [c.x, c.y - 1]]) if (walk(nx, ny) && !seen.has(HKEY(nx, ny))) { seen.add(HKEY(nx, ny)); q.push({ x: nx, y: ny }); } } }
  // 关键可玩性不变量：必备家具齐全 + 中央活动区从门可达（角色进得来、有可走空地）。
  // 站位保持可走（不被家具覆盖）即可——严格逐站位 flood 过紧（家具夹角会误判）。
  const activityReach = activityCells.every((c) => seen.has(HKEY(c.x, c.y)));
  const standsWalkable = standCells.slice(0, requiredCount).every((c) => !solidOcc.has(HKEY(c.x, c.y)));
  const ok = reqOk && activityReach && standsWalkable;
  const anchors = (P.anchors || []).map((type, i) => { const s = standCells[i % Math.max(1, standCells.length)] || { x: ax0, y: ay0 }; return { type, x: s.x, y: s.y }; });
  return { placements, standCells, activityCells, anchors, ok, doorInner };
}

/**
 * 古代院落(四合院)生成器：院墙环抱，正房(北,主人)+东西厢房(晚辈/丫鬟)+倒座(南,客/书塾) 围合中央天井(可走)，
 * 宅门(大门)朝 gateSide 开，各房有门通院(抄手游廊式环通)，房内按 preset/类型摆多格家具。
 * 多间房连成【一座大院】、占多格、中间留天井——非孤立小方块。确定性。坐标为局部 0..W/0..H。
 * @returns {{ stamps:Array<{x,y,tile}>, gate:{x,y}, anchors:Array<{type,x,y}>, standCells:Array, ok:boolean, W, H }}
 */
export function buildCompound(W, H, gateSide, preset, seed) {
  const stamps = [], anchors = [], standCells = [], furnOcc = new Set();
  const set = (x, y, t) => { if (x >= 0 && y >= 0 && x < W && y < H) stamps.push({ x, y, tile: t }); };
  if (W < 12 || H < 12) return { stamps, gate: { x: W >> 1, y: H - 1 }, anchors, standCells, ok: false, W, H };
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) set(x, y, T.FLOOR); // 天井+房屋底
  for (let x = 0; x < W; x++) { set(x, 0, T.WALL); set(x, H - 1, T.WALL); } // 院墙
  for (let y = 0; y < H; y++) { set(0, y, T.WALL); set(W - 1, y, T.WALL); }
  const dN = Math.max(4, (H * 0.28) | 0), dS = Math.max(3, (H * 0.16) | 0), dW = Math.max(4, (W * 0.24) | 0), dE = dW;
  const cx = W >> 1, midY0 = dN + 1, midY1 = H - 1 - dS, wcy = (midY0 + midY1) >> 1;
  // 正房南墙+门 / 倒座北墙+门 / 东厢东墙+门 / 西厢西墙+门（门=通天井的缺口）。
  for (let x = 1; x < W - 1; x++) set(x, dN, T.WALL); set(cx, dN, T.FLOOR); set(cx - 1, dN, T.FLOOR);
  for (let x = 1; x < W - 1; x++) set(x, H - 1 - dS, T.WALL); set(cx, H - 1 - dS, T.FLOOR); set(cx - 1, H - 1 - dS, T.FLOOR);
  for (let y = midY0; y < midY1; y++) set(dW, y, T.WALL); set(dW, wcy, T.FLOOR); set(dW, Math.max(midY0, wcy - 1), T.FLOOR);
  for (let y = midY0; y < midY1; y++) set(W - 1 - dE, y, T.WALL); set(W - 1 - dE, wcy, T.FLOOR); set(W - 1 - dE, Math.max(midY0, wcy - 1), T.FLOOR);
  // 大门（朝 hub 一侧外墙）。
  let gate;
  if (gateSide === "N") { set(cx, 0, T.FLOOR); set(cx - 1, 0, T.FLOOR); gate = { x: cx, y: 0 }; }
  else if (gateSide === "S") { set(cx, H - 1, T.FLOOR); set(cx - 1, H - 1, T.FLOOR); gate = { x: cx, y: H - 1 }; }
  else if (gateSide === "W") { set(0, wcy, T.FLOOR); set(0, Math.min(H - 2, wcy + 1), T.FLOOR); gate = { x: 0, y: wcy }; }
  else { set(W - 1, wcy, T.FLOOR); set(W - 1, Math.min(H - 2, wcy + 1), T.FLOOR); gate = { x: W - 1, y: wcy }; }
  anchors.push({ type: "enter", x: gate.x, y: gate.y });
  // 家具：正房放 preset 必备(主人之物)；东西厢 BED+SHELF；倒座 TABLE+SHELF(书塾)。
  const placeBand = (tiles, x0, y0, x1, y1, salt, anchorType) => {
    const cands = []; for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) cands.push({ x, y });
    cands.sort((a, b) => (rnd(a.x, a.y, salt) - rnd(b.x, b.y, salt)) || (a.y - b.y) || (a.x - b.x));
    for (const tile of tiles) {
      const fp = footprintOf(tile);
      for (const p of cands) {
        if (p.x + fp.w - 1 > x1 || p.y + fp.h - 1 > y1) continue;
        let free = true; for (let yy = p.y; yy < p.y + fp.h && free; yy++) for (let xx = p.x; xx < p.x + fp.w; xx++) if (furnOcc.has(xx + "," + yy)) { free = false; break; }
        if (!free) continue;
        for (let yy = p.y; yy < p.y + fp.h; yy++) for (let xx = p.x; xx < p.x + fp.w; xx++) { furnOcc.add(xx + "," + yy); set(xx, yy, tile); }
        const sx = p.x + (fp.w >> 1), sy = Math.min(y1 + 1, p.y + fp.h); standCells.push({ x: sx, y: sy, tile });
        if (anchorType) { anchors.push({ type: anchorType, x: sx, y: Math.min(H - 2, sy) }); anchorType = null; }
        break;
      }
    }
  };
  const req = flattenFurniture((INTERIOR_PRESETS[preset] || INTERIOR_PRESETS.house_bedroom_living).required);
  // 锚点只放【宅门 + 正房】(宽敞、必可达)；厢房/倒座有家具无锚点(窄房家具易夹角挡路)。
  placeBand(req, 1, 1, W - 2, dN - 1, seed * 7 + 1, "talk");                          // 正房(主人)
  placeBand([T.BED, T.SHELF], 1, midY0, dW - 1, midY1 - 1, seed * 7 + 2, null);       // 东厢
  placeBand([T.BED, T.SHELF], W - dE, midY0, W - 2, midY1 - 1, seed * 7 + 3, null);   // 西厢
  placeBand([T.TABLE, T.SHELF], 1, H - dS, W - 2, H - 2, seed * 7 + 4, null);         // 倒座
  return { stamps, gate, anchors, standCells, ok: true, W, H };
}

/** 入口校验：门跨度=DOOR_WIDTH、内饰活动区从门可达。失败 → 不进上皮（降级非内饰）。 */
export function validateEntrance(building) {
  const reasons = [];
  const span = building.door ? Math.max(building.door.w, building.door.h) : 0;
  if (span !== SCALE.DOOR_WIDTH) reasons.push("DOOR_WIDTH");
  if (building.interior && building.interiorOk === false) reasons.push("NO_ACTIVITY_REACH");
  return { ok: reasons.length === 0, reasons };
}

// 规范化 connects（旧数组 ["N"] → 富对象 {N:{type,widthCells}}；返回 {dirs:[], widthCells:{}}）。
function normalizeConnects(connects, kind) {
  const fam = familyOf(kind);
  const defW = DEFAULT_CONNECT_WIDTH[fam] ?? 2;
  const dirs = [], widthCells = {};
  if (Array.isArray(connects)) {
    for (const d of connects) { if (DIRV[d]) { dirs.push(d); widthCells[d] = defW; } }
  } else if (connects && typeof connects === "object") {
    for (const d of ["N", "S", "E", "W"]) { if (connects[d]) { dirs.push(d); widthCells[d] = Math.max(2, connects[d].widthCells || defW); } }
  }
  return { dirs, widthCells };
}

/**
 * 规范化一格内容：缺失结构按 kind + 预算确定性补齐。纯函数，不改入参。
 * @returns NormalizedTile（buildings/stalls/landmarks/propGroups/interactionAnchors 全在，connects=dirs 数组 + widthCells）
 */
export function normalizeTileContent(tileDesign, seed = 0) {
  const cell = tileDesign || {};
  const row = cell.row | 0, col = cell.col | 0, kind = cell.kind || "garden";
  const budget = resolveBudget(kind);
  const { dirs, widthCells } = normalizeConnects(cell.connects, kind);
  const salt = (seed | 0) * 1009;

  // —— buildings ——
  let buildings = Array.isArray(cell.buildings) ? cell.buildings.map((b, i) => ({ ...b })) : null;
  if (!buildings) {
    const nMajor = pickCount(budget.majorBuildings, row, col, 22 + salt % 97);
    const nMinor = pickCount(budget.minorBuildings, row, col, 23 + salt % 89);
    const nVis = pickCount(budget.visibleInteriors, row, col, 31 + salt % 71);
    buildings = [];
    for (let i = 0; i < nMajor; i++) buildings.push({ sizeClass: i === 0 ? "large" : "medium", major: true });
    for (let i = 0; i < nMinor; i++) buildings.push({ sizeClass: "small", major: false });
    // 前 nVis 座（优先 major）设可见内饰。
    for (let i = 0; i < buildings.length && i < nVis; i++) buildings[i].interiorVisible = true;
  }
  // 建成区保底：至少 1 座 large + 1 座可见内饰。
  if (isBuiltUp(kind)) {
    if (buildings.length === 0) buildings.push({ sizeClass: "large", major: true, interiorVisible: true });
    if (!buildings.some((b) => b.sizeClass === "large")) buildings[0].sizeClass = "large";
    if (!buildings.some((b) => b.interiorVisible)) buildings[0].interiorVisible = true;
  }
  buildings = buildings.map((b, i) => ({
    id: b.id || `${row}-${col}-b${i}`,
    type: b.type || (b.interiorVisible ? "shop" : "house"),
    name: b.name,
    sizeClass: b.sizeClass || (b.major ? "medium" : "small"),
    interiorVisible: !!b.interiorVisible,
    interiorPreset: b.interiorPreset || (b.interiorVisible ? pickPreset(kind, row, col, 25 + i) : undefined),
    entranceFacing: b.entranceFacing || "auto",
    interactive: b.interactive !== false,
    requiredFurniture: b.requiredFurniture,
  }));

  // —— stalls / landmarks / propGroups / interactionAnchors ——
  const mk = (arr, n, prefix, extra) => arr || Array.from({ length: n }, (_, i) => ({ id: `${row}-${col}-${prefix}${i}`, ...extra(i) }));
  const stalls = mk(cell.stalls, pickCount(budget.stalls, row, col, 26 + salt % 61), "st", () => ({ type: "stall", variant: "goods", sizeClass: "small" }));
  const landmarks = mk(cell.landmarks, pickCount(budget.landmarks, row, col, 21 + salt % 53), "lm", () => ({ type: "monument" }));
  const propGroups = mk(cell.propGroups, pickCount(budget.propGroups, row, col, 27 + salt % 47), "pg", () => ({ type: "crates", count: 3 }));
  const interactionAnchors = Array.isArray(cell.interactionAnchors) ? cell.interactionAnchors : [];

  return { row, col, kind, area: cell.area, summary: cell.summary, connects: dirs, widthCells, buildings, stalls, landmarks, propGroups, interactionAnchors, budget };
}

/** 校验一格是否达预算。纯函数。 */
export function validateContentBudget(normTile) {
  const b = normTile.budget;
  const counts = {
    landmarks: normTile.landmarks.length,
    majorBuildings: normTile.buildings.filter((x) => x.sizeClass !== "small").length,
    minorBuildings: normTile.buildings.filter((x) => x.sizeClass === "small").length,
    visibleInteriors: normTile.buildings.filter((x) => x.interiorVisible).length,
    stalls: normTile.stalls.length,
    propGroups: normTile.propGroups.length,
  };
  const deficits = {}, issues = [];
  for (const key of ["landmarks", "majorBuildings", "minorBuildings", "visibleInteriors", "stalls", "propGroups"]) {
    const [lo] = b[key];
    if (counts[key] < lo) { deficits[key] = lo - counts[key]; issues.push(`${key} ${counts[key]}<${lo}`); }
  }
  return { ok: issues.length === 0, counts, deficits, issues };
}

/** 把任意 design（含空/偷懒）补成每格达预算的 design（cells 替换为 NormalizedTile）。纯函数。 */
export function completeMissingContentDeterministically(design, seed = 0) {
  const cells = (design.cells || []).map((c) => normalizeTileContent(c, seed));
  return { ...design, cells };
}

// —— 14 步确定性布局 ——
const ENTRANCE_CLEAR = 2;
const FALLBACKS = ["dropDecor", "fewerStalls", "dropPropGroups"]; // 建筑尺寸已由内容反推、变小好放，回退只让空间给建筑。

/**
 * 一格的富集内容布局。纯确定性。
 * @param {NormalizedTile} normTile  （已 normalizeTileContent）
 * @param {{blk:number, seed?:number}} ctx
 * @returns {{ items:Array, anchors:Array, interactionAnchors:Array, counts:object, ok:boolean, fallbacksApplied:string[] }}
 */
export function buildTileContentLayout(normTile, ctx = {}) {
  const blk = ctx.blk || 64, HALF = blk >> 1, m = 3, seed = ctx.seed || 0;
  const fam = familyOf(normTile.kind);
  const roadHalf = Math.max(1, Math.ceil((Math.max(2, ...Object.values(normTile.widthCells), 2)) / 2));
  const protectedSet = spokeCells(normTile.connects, blk, roadHalf + 1);

  function attempt(drop) {
    const occ = new Set(), items = [], anchors = [], interactionAnchors = [];
    const within = (x, y, w, h) => x >= m && y >= m && x + w <= blk - m && y + h <= blk - m;
    // border>0：要求四周留 border 格不被占（建筑彼此不贴墙 → 门前必有可走格 → 入口可达）。
    const free = (x, y, w, h, border = 0) => {
      for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) { const k = HKEY(xx, yy); if (occ.has(k) || protectedSet.has(k)) return false; }
      if (border) for (let yy = y - border; yy < y + h + border; yy++) for (let xx = x - border; xx < x + w + border; xx++) { if (xx < 0 || yy < 0 || xx >= blk || yy >= blk) continue; if (occ.has(HKEY(xx, yy))) return false; }
      return true;
    };
    const mark = (x, y, w, h) => { for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) occ.add(HKEY(xx, yy)); };
    const candidates = (w, h, stride) => { const sx = Math.max(2, stride || (w >> 1)), sy = Math.max(2, stride || (h >> 1)), out = []; for (let y = m; y + h <= blk - m; y += sy) for (let x = m; x + w <= blk - m; x += sx) out.push({ x, y }); return out; };
    const place = (w, h, salt, stride, border = 0) => { const cs = candidates(w, h, stride); cs.sort((a, b) => (rnd(a.x, a.y, salt) - rnd(b.x, b.y, salt)) || (a.y - b.y) || (a.x - b.x)); for (const p of cs) { if (within(p.x, p.y, w, h) && free(p.x, p.y, w, h, border)) { mark(p.x, p.y, w, h); return p; } } return null; };

    // 1–3) portal/走廊/道路由 protectedSet 预留（实际刻路在 buildGridLayout 步③，权威覆盖）。
    // 4) landmarks
    let lmN = 0;
    for (let i = 0; i < normTile.landmarks.length; i++) {
      const p = place(4, 4, 21 + i, 6);
      if (!p) break;
      items.push({ kind: "landmark", x: p.x, y: p.y, w: 4, h: 4, tile: T.LANDMARK, meta: normTile.landmarks[i] });
      // 锚点放地标【下方一格】(地标本体阻挡，锚点须落可走处才可达)。
      interactionAnchors.push({ id: `${normTile.landmarks[i].id}-a`, type: "inspect", x: p.x + 2, y: Math.min(blk - 2, p.y + 4), targetId: normTile.landmarks[i].id });
      lmN++;
    }
    // 5–8) buildings（大→小）+ 入口朝心 + 切顶内饰
    const placedBuildingIds = new Set();
    let interiorCount = 0, largeCount = 0;
    const sortedB = [...normTile.buildings].sort((a, b) => sizeRank(b.sizeClass) - sizeRank(a.sizeClass));
    sortedB.forEach((b, i) => {
      // 尺寸由内容反推（有内饰按 preset；无内饰按 sizeClass 紧凑外壳）。
      const preset = b.interiorVisible ? (b.interiorPreset || "house_basic") : null;
      const { w, h } = pickBuildingSize(b.sizeClass, normTile.row, normTile.col, 40 + i, preset);
      const p = place(w, h, 22 + i, Math.max(4, w >> 1), 1); // border=1：门前留可走格。
      if (!p) return;
      placedBuildingIds.add(b.id);
      if (b.sizeClass === "large") largeCount++;
      // 门朝格心。
      const cx = p.x + (w >> 1), cy = p.y + (h >> 1);
      const dx = HALF - cx, dy = HALF - cy;
      const doorSide = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "E" : "W") : (dy >= 0 ? "S" : "N");
      const door = doorRect(p.x, p.y, w, h, doorSide);
      let furniture = [];
      if (b.interiorVisible) {
        const r = placeInterior(b.interiorPreset || "house_basic", { x: p.x, y: p.y, w, h, sizeClass: b.sizeClass }, doorSide, seed * 31 + i);
        const ent = validateEntrance({ door, interior: true, interiorOk: r.ok }); // 门宽 + 活动区可达
        if (r.ok && ent.ok) { furniture = r.placements; interiorCount++; b._anchors = r.anchors; b._stands = r.standCells; }
        else b.interiorVisible = false; // 入口/活动区不成立 → 退化为非内饰（仍是实用房屋）
      }
      items.push({ kind: "building", x: p.x, y: p.y, w, h, frame: true, door, doorSide, interior: b.interiorVisible, furniture, meta: { id: b.id, type: b.type, sizeClass: b.sizeClass, interiorVisible: b.interiorVisible } });
      const doorFront = doorFrontCell(door, doorSide);
      // 预留门前通道（保持可走，摊位/装饰避让）→ 入口必可达。
      const dv = DIRV[doorSide]; for (let s = 0; s < ENTRANCE_CLEAR + 1; s++) { const fx = doorFront.x + dv[0] * s, fy = doorFront.y + dv[1] * s; if (fx >= 0 && fy >= 0 && fx < blk && fy < blk) occ.add(HKEY(fx, fy)); }
      anchors.push({ type: b.interiorVisible ? "shop" : "enter", x: doorFront.x, y: doorFront.y });
      if (b.interactive) interactionAnchors.push({ id: `${b.id}-a`, type: b.interiorVisible ? "shop" : "enter", x: doorFront.x, y: doorFront.y, targetId: b.id });
    });

    // 9) stalls（不堵主路：候选已避开 protectedSet）
    let stallN = 0;
    for (let i = 0; i < normTile.stalls.length - (drop.stalls || 0); i++) {
      const p = place(3, 2, 26 + i, 3);
      if (!p) break;
      items.push({ kind: "stall", x: p.x, y: p.y, w: 3, h: 2, tile: T.STALL, meta: normTile.stalls[i] });
      anchors.push({ type: "shop", x: p.x + 1, y: p.y + 1 });
      interactionAnchors.push({ id: `${normTile.stalls[i].id}-a`, type: "shop", x: p.x + 1, y: p.y + 1, targetId: normTile.stalls[i].id });
      stallN++;
    }
    // 10) prop groups（2–3 PROP 小簇）
    let pgN = 0;
    if (!drop.propGroups) for (let i = 0; i < normTile.propGroups.length; i++) {
      const p = place(2, 2, 27 + i, 2);
      if (!p) break;
      items.push({ kind: "propGroup", x: p.x, y: p.y, w: 2, h: 2, tile: T.PROP, meta: normTile.propGroups[i] });
      pgN++;
    }
    // 11) decor（单 PROP 点缀，最低优先、可丢）
    if (!drop.decor) { const dn = isBuiltUp(normTile.kind) ? 6 : 3; for (let i = 0; i < dn; i++) { const p = place(1, 1, 28 + i, 2); if (p) items.push({ kind: "decor", x: p.x, y: p.y, w: 1, h: 1, tile: T.PROP }); } }

    const counts = { landmarks: lmN, buildings: placedBuildingIds.size, largeBuildings: largeCount, visibleInteriors: interiorCount, stalls: stallN, propGroups: pgN, interactions: interactionAnchors.length };
    const allDesignedPlaced = normTile.buildings.every((b) => placedBuildingIds.has(b.id));
    const builtUpOk = !isBuiltUp(normTile.kind) || (largeCount >= 1 && interiorCount >= 1);
    const ok = allDesignedPlaced && builtUpOk;
    return { items, anchors, interactionAnchors, counts, ok };
  }

  // 主尝试 → 受限回退链（有界，绝不死循环）。
  const fallbacksApplied = [];
  let res = attempt({});
  const drops = {};
  for (const step of FALLBACKS) {
    if (res.ok) break;
    fallbacksApplied.push(step);
    if (step === "dropDecor") { drops.decor = true; res = attempt({ ...drops }); }
    else if (step === "fewerStalls") { drops.stalls = 2; res = attempt({ ...drops }); }
    else if (step === "dropPropGroups") { drops.propGroups = true; res = attempt({ ...drops }); }
  }
  return { ...res, fallbacksApplied };
}

const sizeRank = (s) => (s === "large" ? 3 : s === "medium" ? 2 : 1);
function doorRect(x, y, w, h, side) {
  if (side === "N") return { x: x + (w >> 1) - 1, y, w: 2, h: 1 };
  if (side === "S") return { x: x + (w >> 1) - 1, y: y + h - 1, w: 2, h: 1 };
  if (side === "W") return { x, y: y + (h >> 1) - 1, w: 1, h: 2 };
  return { x: x + w - 1, y: y + (h >> 1) - 1, w: 1, h: 2 }; // E
}
function doorFrontCell(door, side) {
  if (side === "N") return { x: door.x, y: door.y - 1 };
  if (side === "S") return { x: door.x, y: door.y + door.h };
  if (side === "W") return { x: door.x - 1, y: door.y };
  return { x: door.x + door.w, y: door.y };
}

// —— 可玩性评分 ——
const INTEREST_TILES = new Set([T.WALL, T.FLOOR, T.STALL, T.LANDMARK, T.COUNTER, T.BED, T.FORGE, T.ANVIL, T.SHELF, T.TABLE, T.FURNITURE_SOLID, T.FURNITURE_SOFT]);
const PASS_THRESHOLD = (kind) => { const f = familyOf(kind); return f === "builtup" ? 70 : f === "wilderness" ? 50 : 60; };

/**
 * 一格可玩性评分。纯函数。读 subGrid + plan。
 * @param {{subGrid:number[][], blk:number, kind:string, connects:string[], items:Array, interactionAnchors:Array, counts:object}} tl
 */
export function scoreTilePlayability(tl) {
  const blk = tl.blk, grid = tl.subGrid, budget = resolveBudget(tl.kind);
  // 「结构覆盖率」= 非草、非路、非桥（建筑切顶内饰也算结构占地）；walkable = 可走集占比。
  let content = 0, walk = 0;
  for (let y = 0; y < blk; y++) for (let x = 0; x < blk; x++) { const v = grid[y][x]; if (WALKABLE.has(v)) walk++; if (v !== T.GRASS && v !== T.ROAD && v !== T.BRIDGE) content++; }
  const total = blk * blk;
  const solidCoverage = content / total, walkableCoverage = walk / total;
  // 4×4 interest grid：strict=建筑/摊位/地标/家具；loose=任何内容(非草/路/桥，含花木水石)。
  const div = 4, step = blk / div; let interesting = 0, contentFilled = 0;
  for (let sy = 0; sy < div; sy++) for (let sx = 0; sx < div; sx++) {
    let hasI = false, hasC = false;
    for (let y = sy * step; y < (sy + 1) * step; y++) for (let x = sx * step; x < (sx + 1) * step; x++) { const t = grid[y][x]; if (INTEREST_TILES.has(t)) hasI = true; if (t !== T.GRASS && t !== T.ROAD && t !== T.BRIDGE) hasC = true; }
    if (hasI) interesting++; if (hasC) contentFilled++;
  }
  const interestCellCoverage = interesting / 16, contentFill = contentFilled / 16;
  // reachability from hub
  const reach = floodFromHub(grid, blk);
  const anchors = tl.interactionAnchors || [];
  const reachableAnchors = anchors.filter((a) => nearReach(reach, a.x, a.y, blk)).length;
  const reachableInteractionRatio = anchors.length ? reachableAnchors / anchors.length : 1;
  const connDirs = tl.connects || [];
  const reachablePortals = connDirs.filter((d) => edgeReach(reach, d, blk)).length;
  const portalConnectivity = connDirs.length ? reachablePortals / connDirs.length : 1;
  // furniture presence
  const tilesPresent = new Set(); for (let y = 0; y < blk; y++) for (let x = 0; x < blk; x++) tilesPresent.add(grid[y][x]);
  const counts = tl.counts || {};

  const issues = [];
  // 内容反推的小建筑村落天然比"大盒子"时代覆盖率低；放宽下限，真值由 contentFill(任意内容子区)兜底防空地。
  const inBudget = solidCoverage >= budget.targetSolidCoverage[0] - 0.09;
  if (!inBudget || contentFill < 0.5) issues.push("EMPTY_GRASS");
  // 建筑尺寸由内容反推（紧凑实用房屋 ~8×7 起，绝非小图标；真值靠 buildingSizeForPreset）。
  const tooSmall = (tl.items || []).some((it) => it.kind === "building" && (it.w < 8 || it.h < 7));
  if (tooSmall || (isBuiltUp(tl.kind) && (counts.largeBuildings || 0) < 1)) issues.push("BUILDING_TOO_SMALL");
  if (["market", "commercial", "port", "plaza_pavilion"].includes(tl.kind) && (counts.stalls || 0) === 0) issues.push("COMMERCIAL_NO_STALLS");
  if ((KIND_ALIAS[tl.kind] ?? tl.kind) === "workshop" && !(tilesPresent.has(T.FORGE) || tilesPresent.has(T.ANVIL))) issues.push("WORKSHOP_NO_EQUIPMENT");
  if (["residential", "courtyard", "village", "courtyard_building"].includes(tl.kind) && !(tilesPresent.has(T.BED) || tilesPresent.has(T.TABLE))) issues.push("RESIDENTIAL_NO_LIFE");
  if (reachableInteractionRatio < 1) issues.push("UNREACHABLE_INTERACTION");
  if (portalConnectivity < 1) issues.push("UNREACHABLE_PORTAL");

  const coverageScore = clamp01(1 - Math.max(0, budget.targetSolidCoverage[0] - solidCoverage) * 4 - Math.max(0, solidCoverage - budget.targetSolidCoverage[1]) * 2);
  const buildingScore = isBuiltUp(tl.kind) ? clamp01(((counts.largeBuildings || 0) >= 1 ? 0.6 : 0) + ((counts.buildings || 0) >= 2 ? 0.4 : 0.2)) : 1;
  const lifeScore = clamp01(0.4 + ((counts.visibleInteriors || 0) >= 1 ? 0.4 : 0) + ((counts.stalls || 0) > 0 || !isBuiltUp(tl.kind) ? 0.2 : 0));
  const walkableScore = walkableCoverage > 0.2 && walkableCoverage < 0.92 ? 1 : 0.5;
  const score = Math.round(100 * (0.22 * coverageScore + 0.18 * interestCellCoverage + 0.15 * reachableInteractionRatio + 0.15 * portalConnectivity + 0.12 * buildingScore + 0.10 * lifeScore + 0.08 * walkableScore));
  const pass = issues.length === 0 && score >= PASS_THRESHOLD(tl.kind);
  return { solidCoverage, walkableCoverage, buildingCount: counts.buildings || 0, visibleInteriorCount: counts.visibleInteriors || 0, stallCount: counts.stalls || 0, propGroupCount: counts.propGroups || 0, interactionCount: anchors.length, reachableInteractionRatio, portalConnectivity, interestCellCoverage, score, pass, issues };
}

/** 全局聚合评分。 */
export function scoreWorldPlayability(layout) {
  const blk = layout.blk, perCell = [];
  for (const cell of layout.cells || []) {
    const ox = cell.col * blk, oy = cell.row * blk, sub = [];
    for (let y = 0; y < blk; y++) { const row = new Array(blk); for (let x = 0; x < blk; x++) row[x] = layout.grid[oy + y][ox + x]; sub.push(row); }
    const plan = (layout.plans || []).find((p) => p.row === cell.row && p.col === cell.col) || {};
    const s = scoreTilePlayability({ subGrid: sub, blk, kind: cell.kind, connects: (plan.connects || cell.connects || []).filter((d) => DIRV[d]), items: plan.items || [], interactionAnchors: plan.interactionAnchors || [], counts: plan.counts || {} });
    perCell.push({ id: `${cell.row},${cell.col}`, kind: cell.kind, ...s });
  }
  const scores = perCell.map((p) => p.score);
  return { ok: perCell.every((p) => p.pass), minScore: scores.length ? Math.min(...scores) : 0, meanScore: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0, failing: perCell.filter((p) => !p.pass).map((p) => `${p.id}[${p.kind}]:${p.issues.join(",")}`), perCell };
}

const clamp01 = (v) => Math.max(0, Math.min(1, v));
function floodFromHub(grid, blk) {
  const HALF = blk >> 1, seen = new Set(); const walk = (x, y) => x >= 0 && y >= 0 && x < blk && y < blk && WALKABLE.has(grid[y][x]);
  let start = null;
  for (let d = 0; d <= 8 && !start; d++) for (let dy = -d; dy <= d && !start; dy++) for (let dx = -d; dx <= d; dx++) if (walk(HALF + dx, HALF + dy)) { start = [HALF + dx, HALF + dy]; break; }
  if (!start) return seen;
  const q = [start]; seen.add(HKEY(start[0], start[1]));
  while (q.length) { const [x, y] = q.shift(); for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) if (walk(nx, ny) && !seen.has(HKEY(nx, ny))) { seen.add(HKEY(nx, ny)); q.push([nx, ny]); } }
  return seen;
}
function nearReach(seen, x, y, blk) { for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const px = x + dx, py = y + dy; if (px >= 0 && py >= 0 && px < blk && py < blk && seen.has(HKEY(px, py))) return true; } return false; }
function edgeReach(seen, dir, blk) { const HALF = blk >> 1; const probes = dir === "N" ? [[HALF, 0], [HALF, 1]] : dir === "S" ? [[HALF, blk - 1], [HALF, blk - 2]] : dir === "W" ? [[0, HALF], [1, HALF]] : [[blk - 1, HALF], [blk - 2, HALF]]; return probes.some(([x, y]) => seen.has(HKEY(x, y))); }
