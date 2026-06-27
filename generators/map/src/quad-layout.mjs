// generators/map/src/quad-layout.mjs
// WX-MAP-REQ-011 — 布局优先大地图 + 同源碰撞（确定性、进 CI、逐字节复现）。
//
// 一份确定性「块布局」当唯一真值（借鉴 openworld「结构=美术同源」）：
//   solveBlockLayout → typed 网格（中心十字主路 + 各接缝边中点缝路 + 河带架桥 + 建筑 + 树丛 + 草地）
//   deriveCollision  → 同源导出碰撞（水/墙/树阻挡，路/桥/草/室内地板可走）
//   renderLayoutBackground → 由同一布局渲染程序化背景（逐格与碰撞一致 → 所见即所走）
// 大网格 344×192 @ tile=8（= 2752×1536，与原版单图同尺寸）。无挂钟/随机 → 同输入逐字节一致。

import { encodePng } from "./png-encode.mjs";

export const GRID_W = 344;
export const GRID_H = 192;
export const TILE = 8;

// 单元类型。
export const T = { GRASS: 0, WALL: 1, WATER: 2, TREE: 3, ROAD: 4, BRIDGE: 5, FLOOR: 6 };
const WALKABLE_TYPES = new Set([T.GRASS, T.ROAD, T.BRIDGE, T.FLOOR]);

const SIDES = ["north", "south", "east", "west"];

function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

const midX = Math.floor(GRID_W / 2);
const midY = Math.floor(GRID_H / 2);

function newGrid(fill) {
  const g = new Array(GRID_H);
  for (let y = 0; y < GRID_H; y++) g[y] = new Array(GRID_W).fill(fill);
  return g;
}

// 接缝边中点处的 portal 中心格（落在主路上，必连通）。
function portalCenterFor(side) {
  if (side === "north") return { x: midX, y: 1 };
  if (side === "south") return { x: midX, y: GRID_H - 2 };
  if (side === "west") return { x: 1, y: midY };
  return { x: GRID_W - 2, y: midY }; // east
}

/**
 * 求解一块的确定性布局。
 * @param {string} blockId
 * @param {string[]} seamSides  本块接缝边（在这些边凿开主路缺口 + 放 portal）
 * @returns {{ blockId, gridWidth, gridHeight, tileSize, grid:number[][], portalCenters:Record<string,{x,y}>, regions:{forest:object, village:object, river:object} }}
 */
export function solveBlockLayout(blockId, seamSides = []) {
  const h = fnv1a(blockId);
  const grid = newGrid(T.GRASS);
  const sides = seamSides.filter((s) => SIDES.includes(s));

  // 1) 河带（先铺水，再让路在其上架桥）。**只跨约 62% 长度、留一段可走缺口** →
  //    不把地图切成互不相通的两半（其余靠路 + 缺口保持整体连通）；orientation/offset 由哈希定。
  const riverVertical = (h & 1) === 0;
  const riverWidth = 10;
  const river = {};
  if (riverVertical) {
    const col = (h >> 1) % 2 === 0 ? Math.floor(GRID_W * 0.25) : Math.floor(GRID_W * 0.75);
    const fromTop = (h >> 2) % 2 === 0;
    const span = Math.floor(GRID_H * 0.62);
    const y0 = fromTop ? 1 : GRID_H - 1 - span;
    const y1 = fromTop ? span : GRID_H - 1;
    river.orientation = "vertical";
    river.start = col;
    river.width = riverWidth;
    river.gap = fromTop ? "bottom" : "top";
    for (let y = y0; y < y1; y++) for (let x = col; x < col + riverWidth && x < GRID_W; x++) grid[y][x] = T.WATER;
  } else {
    const row = (h >> 1) % 2 === 0 ? Math.floor(GRID_H * 0.28) : Math.floor(GRID_H * 0.72);
    const fromLeft = (h >> 2) % 2 === 0;
    const span = Math.floor(GRID_W * 0.62);
    const x0 = fromLeft ? 1 : GRID_W - 1 - span;
    const x1 = fromLeft ? span : GRID_W - 1;
    river.orientation = "horizontal";
    river.start = row;
    river.width = riverWidth;
    river.gap = fromLeft ? "right" : "left";
    for (let x = x0; x < x1; x++) for (let y = row; y < row + riverWidth && y < GRID_H; y++) grid[y][x] = T.WATER;
  }

  // 2) 道路网：不再是死板的全幅十字。一个哈希定位的「路口 hub」，只向**实际接缝边**牵一条
  //    带拐弯（L 形）的路。重点是「能连接」——所有接缝口都通到 hub → 互相可达；非接缝边不留死路。
  //    接缝端点固定在该边几何中点（与相邻块共享边中点重合 → 跨块对齐），仅内部走线随块变化。
  const ROAD_HALF = 3; // 6 格宽。
  const layRoad = (x, y) => {
    if (x < 0 || y < 0 || x >= GRID_W || y >= GRID_H) return;
    grid[y][x] = grid[y][x] === T.WATER ? T.BRIDGE : T.ROAD;
  };
  const thickAt = (cx, cy) => {
    for (let dy = -ROAD_HALF; dy <= ROAD_HALF; dy++)
      for (let dx = -ROAD_HALF; dx <= ROAD_HALF; dx++) layRoad(cx + dx, cy + dy);
  };
  const hLine = (x0, x1, y) => {
    const lo = Math.min(x0, x1);
    const hi = Math.max(x0, x1);
    for (let x = lo; x <= hi; x++) thickAt(x, y);
  };
  const vLine = (y0, y1, x) => {
    const lo = Math.min(y0, y1);
    const hi = Math.max(y0, y1);
    for (let y = lo; y <= hi; y++) thickAt(x, y);
  };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const hubX = clamp(midX + ((h >>> 4) % 80) - 40, 48, GRID_W - 48);
  const hubY = clamp(midY + ((h >>> 11) % 60) - 30, 40, GRID_H - 40);
  thickAt(hubX, hubY);
  // L 形路：hub → 各接缝边中点（端点固定在边中点，保证跨块对齐）。
  sides.forEach((side, idx) => {
    const ep = portalCenterFor(side);
    const hFirst = ((h >>> (idx * 2)) & 1) === 0;
    if (hFirst) {
      hLine(hubX, ep.x, hubY);
      vLine(hubY, ep.y, ep.x);
    } else {
      vLine(hubY, ep.y, hubX);
      hLine(hubX, ep.x, ep.y);
    }
  });

  // 3) 森林（一角的树丛区，~75% 密度）。仅落草地，跳过路/桥/水。
  const corners = [
    { x: 12, y: 12 },
    { x: GRID_W - 12 - 110, y: 12 },
    { x: 12, y: GRID_H - 12 - 64 },
    { x: GRID_W - 12 - 110, y: GRID_H - 12 - 64 },
  ];
  const forestIdx = h % 4;
  const forestCorner = corners[forestIdx];
  const forest = { x: forestCorner.x, y: forestCorner.y, w: 110, h: 64 };
  for (let y = forest.y; y < forest.y + forest.h; y++) {
    for (let x = forest.x; x < forest.x + forest.w; x++) {
      if (grid[y][x] !== T.GRASS) continue;
      if ((fnv1a(`${blockId}|t|${x}|${y}`) & 3) !== 0) grid[y][x] = T.TREE; // ~75%
    }
  }

  // 4) 村落（另一角的建筑群，实心 WALL footprint）。跳过路/桥/水。
  let villageIdx = (h >>> 3) % 4;
  if (villageIdx === forestIdx) villageIdx = (villageIdx + 1) % 4; // 村落与森林不同角。
  const villageCorner = corners[villageIdx];
  const village = { x: villageCorner.x, y: villageCorner.y, w: 120, h: 80, buildings: [] };
  const bw = 18;
  const bh = 12;
  const gap = 8;
  for (let by = village.y; by + bh <= village.y + village.h; by += bh + gap) {
    for (let bx = village.x; bx + bw <= village.x + village.w; bx += bw + gap) {
      let blocked = false;
      for (let y = by; y < by + bh && !blocked; y++)
        for (let x = bx; x < bx + bw; x++) if (grid[y][x] !== T.GRASS) { blocked = true; break; }
      if (blocked) continue;
      for (let y = by; y < by + bh; y++) for (let x = bx; x < bx + bw; x++) grid[y][x] = T.WALL;
      village.buildings.push({ x: bx, y: by, w: bw, h: bh });
    }
  }

  // 5) 边界墙 + 在接缝边凿开主路缺口。
  for (let x = 0; x < GRID_W; x++) {
    grid[0][x] = T.WALL;
    grid[GRID_H - 1][x] = T.WALL;
  }
  for (let y = 0; y < GRID_H; y++) {
    grid[y][0] = T.WALL;
    grid[y][GRID_W - 1] = T.WALL;
  }
  // 在接缝边的几何中点 ± ROAD_HALF 凿开缺口（与 L 形路端点对齐 + 跨块共享中点 → 接缝对齐）。
  const portalCenters = {};
  for (const side of sides) {
    if (side === "north") for (let x = midX - ROAD_HALF; x <= midX + ROAD_HALF; x++) grid[0][x] = T.ROAD;
    else if (side === "south") for (let x = midX - ROAD_HALF; x <= midX + ROAD_HALF; x++) grid[GRID_H - 1][x] = T.ROAD;
    else if (side === "west") for (let y = midY - ROAD_HALF; y <= midY + ROAD_HALF; y++) grid[y][0] = T.ROAD;
    else for (let y = midY - ROAD_HALF; y <= midY + ROAD_HALF; y++) grid[y][GRID_W - 1] = T.ROAD;
    const c = portalCenterFor(side);
    grid[c.y][c.x] = grid[c.y][c.x] === T.WATER ? T.BRIDGE : T.ROAD;
    portalCenters[side] = c;
  }

  return {
    blockId,
    gridWidth: GRID_W,
    gridHeight: GRID_H,
    tileSize: TILE,
    grid,
    portalCenters,
    regions: { forest, village, river },
  };
}

/** 由布局同源导出 0/1 碰撞网格（1=阻挡）。水/墙/树阻挡，路/桥/草/室内地板可走。 */
export function deriveCollision(layout) {
  const { grid, gridWidth, gridHeight } = layout;
  const out = new Array(gridHeight);
  for (let y = 0; y < gridHeight; y++) {
    out[y] = new Array(gridWidth);
    for (let x = 0; x < gridWidth; x++) out[y][x] = WALKABLE_TYPES.has(grid[y][x]) ? 0 : 1;
  }
  return out;
}

/** 阻挡格占比（0..1）。 */
export function blockedRatio(collision) {
  let blocked = 0;
  let total = 0;
  for (const row of collision) for (const v of row) {
    total++;
    if (v === 1) blocked++;
  }
  return total ? blocked / total : 0;
}

// 每类型基色（草地按块哈希微调，增加块间区分）。
function paletteFor(blockId) {
  const h = fnv1a(blockId);
  return {
    [T.GRASS]: [70 + (h & 31), 120 + ((h >> 5) & 31), 70 + ((h >> 10) & 15)],
    [T.ROAD]: [186, 168, 128],
    [T.BRIDGE]: [150, 116, 80],
    [T.WATER]: [70, 120, 180],
    [T.TREE]: [40, 92, 52],
    [T.WALL]: [120, 86, 64],
    [T.FLOOR]: [196, 178, 140],
  };
}

/** 由同一布局渲染程序化背景 PNG（逐格颜色与碰撞类型一致 → 所见即所走）。 */
export function renderLayoutBackground(layout) {
  const { grid, gridWidth, gridHeight, tileSize, blockId } = layout;
  const W = gridWidth * tileSize;
  const H = gridHeight * tileSize;
  const pal = paletteFor(blockId);
  const buf = Buffer.alloc(W * H * 4);
  for (let gy = 0; gy < gridHeight; gy++) {
    for (let gx = 0; gx < gridWidth; gx++) {
      const rgb = pal[grid[gy][gx]] || pal[T.GRASS];
      for (let yy = 0; yy < tileSize; yy++) {
        const row = (gy * tileSize + yy) * W;
        for (let xx = 0; xx < tileSize; xx++) {
          const o = (row + gx * tileSize + xx) * 4;
          buf[o] = rgb[0];
          buf[o + 1] = rgb[1];
          buf[o + 2] = rgb[2];
          buf[o + 3] = 255;
        }
      }
    }
  }
  return encodePng(W, H, buf);
}

export { WALKABLE_TYPES };
