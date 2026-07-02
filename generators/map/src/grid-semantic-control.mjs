// generators/map/src/grid-semantic-control.mjs
// WX-GEN-REQ-017（拟）— 「干净语义控制图」：纯确定性，无 sharp / 无 IO（可被 root vitest import）。
//
// 背景：过去把「调试草图」（~20 色 PALETTE，含家具/子类细分）直接喂给出图 AI 当唯一空间参照，
// 导致 AI 要么原样复刻扁平色块，要么被要求"加纹理"后加出难看的逐像素噪点，而不是正确的成簇像素艺术纹理。
// 现在拆成两张图，各司其职：
//   (a) 开发调试草图（既有、不变 —— 继续用 grid-world.mjs 的 PALETTE）—— 只给开发者查碰撞/路网/建筑，绝不喂给 AI。
//   (b) 本模块：仅 ~9-10 个纯色的「干净语义控制图」—— 只喂给 AI，用来说"大致什么东西在大致什么地方"，
//       绝不是"最终应该长什么样"。
//
// 红线：本模块是纯函数（无 sharp/IO/挂钟/Math.random）；PNG 编码放在 renderSemanticControlPng 的 sharp-DI 包装。

import { T } from "./grid-content.mjs";

/**
 * 语义控制图图例：每个宽泛空间类别 → 一个饱和纯色 [R,G,B]（无抗锯齿/无渐变，仅这些色）。
 * 只保留玩法结构真正需要精确对位的类别（建筑/路/桥/水/入口）；树/草/花/石等纯装饰性地被
 * 一律归并为单一 ground（统一绿色，即"绿幕"）——这些细节交给 AI 自由发挥，本图不替它决定，
 * 类别越少，控制图本身也越干净、越容易人工核对/编辑。
 */
export const SEMANTIC_CONTROL_LEGEND = {
  road: [255, 255, 0],          // 纯黄
  water: [0, 0, 255],           // 纯蓝
  buildingFloor: [230, 210, 170], // 纯米黄
  buildingWall: [255, 0, 0],    // 纯红
  bridge: [139, 69, 19],        // 纯棕
  entrance: [255, 255, 255],    // 纯白（专门标记门/入口缺口格）
  ground: [0, 200, 0],          // 纯绿（"绿幕"——树/草/花/石等一切非结构地被的统一占位色）
};

/**
 * 把一个 T.* 格值（+ 该格是否落在某 item 的 door 矩形内）分类为语义控制图的一个类别 key。
 * @param {number} tileValue  T.* 值
 * @param {boolean} [isDoorGap]  该格是否是某建筑 door 矩形内的缺口格（仅当 tileValue===T.FLOOR 时才可能生效）
 * @returns {string} SEMANTIC_CONTROL_LEGEND 的一个 key
 */
export function classifyTileForControl(tileValue, isDoorGap = false) {
  switch (tileValue) {
    case T.ROAD:
      return "road";
    case T.BRIDGE:
      return "bridge"; // 桥与路分开成独立类别，不并入 road
    case T.WATER:
      return "water";
    case T.WALL:
      return "buildingWall";
    case T.TREE:
    case T.GRASS:
    case T.FLOWER:
    case T.ROCK:
      return "ground"; // 纯装饰性地被，统一绿幕占位，不替 AI 决定具体画法
    case T.FLOOR:
      return isDoorGap ? "entrance" : "buildingFloor";
    default:
      // 其余一切（家具 11-20、STALL、PROP、LANDMARK、ANCHOR）粗归为 buildingFloor：
      // 这些都紧贴/位于建筑内外，本图只是粗控制图、非最终美术，不为它们发明新类别。
      return "buildingFloor";
  }
}

/**
 * 计算某 tile 内某建筑 item 的 door 矩形对应的「本 tile 局部坐标」占用格集合（key："x,y"）。
 * item.x/y 是 item 在其所属 tile 内的局部坐标（0..blk），door.x/y 是相对 item bbox 的局部坐标。
 * @param {{x:number,y:number,door?:{x:number,y:number,w:number,h:number}}} item
 * @returns {Set<string>} "x,y" 局部（tile 内）坐标集合
 */
function doorLocalCellsForItem(item) {
  const set = new Set();
  if (!item || !item.door) return set;
  const { x: dx, y: dy, w: dw, h: dh } = item.door;
  for (let yy = 0; yy < dh; yy++) {
    for (let xx = 0; xx < dw; xx++) {
      set.add(`${item.x + dx + xx},${item.y + dy + yy}`);
    }
  }
  return set;
}

// 桥视觉膨胀半径（仅影响本渲染函数输出的控制图像素，不改 bp.grid/collision——窄河上的桥在真实网格里
// 可能只有几格宽/长，视觉信号弱，AI 容易把它误画成栅栏/小黑块；把 bridge 色朝相邻 water 格膨胀几圈，
// 让出图模型看到一块更明显、更像"桥应该多大"的色块，纯视觉增强，不代表玩法判定范围变化）。
const BRIDGE_VISUAL_DILATION_RADIUS = 3;

// 分层控制图的专用色（非 SEMANTIC_CONTROL_LEGEND 类别色）：mask/skeleton 用极简高对比配色，
// 让图像模型一眼看清「桥跨的精确位置」与「路→桥→路的连续通路」，而不必从多类别底图里推断。
const LAYER_COLORS = {
  bg: [0, 0, 0],           // 背景/无关：纯黑
  bridge: [255, 255, 255], // 桥跨：纯白（mask 主体）
  water: [0, 80, 255],     // 水体：蓝（给桥 mask 提供「桥压在水上」的上下文）
  path: [255, 255, 0],     // 连续通路（road∪bridge）：黄（path skeleton 主体）
};

/**
 * 共享分类器（纯函数）：把 blueprint 的每个格分类为 SEMANTIC_CONTROL_LEGEND 的 key，并应用桥视觉膨胀。
 * base 语义图 / 桥 mask / path skeleton 三层都基于同一份 keys，保证像素级一致（桥 mask 里的桥形状
 * 与 base 图里的桥形状逐格相同）。
 * @param {{grid:number[][], gridW:number, gridH:number, tiles?:Array}} bp
 * @returns {{ keys: string[][], gridW:number, gridH:number }}
 */
export function classifyGridToKeys(bp) {
  const { grid, gridW, gridH, tiles } = bp;
  const blk = tiles && tiles.length ? deriveBlkFromGrid(gridW, tiles) : gridW;

  // 预计算每个 tile 的门缺口局部格集合（避免每像素重算）。
  const doorSetByTile = new Map();
  if (tiles) {
    for (let r = 0; r < tiles.length; r++) {
      for (let c = 0; c < tiles[r].length; c++) {
        const items = (tiles[r][c] && tiles[r][c].items) || [];
        const set = new Set();
        for (const it of items) {
          for (const key of doorLocalCellsForItem(it)) set.add(key);
        }
        doorSetByTile.set(`${r},${c}`, set);
      }
    }
  }

  // 第一遍：逐格分类（先不写颜色），同时收集 bridge 格坐标，供第二遍膨胀使用。
  const keys = new Array(gridH);
  const bridgeCells = [];
  for (let y = 0; y < gridH; y++) {
    const row = grid[y];
    const tr = Math.floor(y / blk);
    const localY = y - tr * blk;
    const keyRow = new Array(gridW);
    for (let x = 0; x < gridW; x++) {
      const tc = Math.floor(x / blk);
      const localX = x - tc * blk;
      const v = row[x];
      let isDoorGap = false;
      if (v === T.FLOOR) {
        const set = doorSetByTile.get(`${tr},${tc}`);
        if (set && set.has(`${localX},${localY}`)) isDoorGap = true;
      }
      const key = classifyTileForControl(v, isDoorGap);
      keyRow[x] = key;
      if (key === "bridge") bridgeCells.push([x, y]);
    }
    keys[y] = keyRow;
  }

  // 第二遍：把每个 bridge 格半径 R 内、当前仍是 water 的格视觉膨胀为 bridge（仅渲染层面，不改 bp）。
  const R = BRIDGE_VISUAL_DILATION_RADIUS;
  for (const [bx, by] of bridgeCells) {
    for (let dy = -R; dy <= R; dy++) {
      const y = by + dy;
      if (y < 0 || y >= gridH) continue;
      for (let dx = -R; dx <= R; dx++) {
        if (dx * dx + dy * dy > R * R) continue;
        const x = bx + dx;
        if (x < 0 || x >= gridW) continue;
        if (keys[y][x] === "water") keys[y][x] = "bridge";
      }
    }
  }

  return { keys, gridW, gridH };
}

/**
 * 【base 语义图】纯函数、无 sharp：由 blueprint 渲染出 1:1 像素/格 的 RAW RGBA 缓冲区。
 * 门缺口格渲染为 entrance 色；bridge 类别格周围一定半径内的 water 格视觉膨胀为 bridge 色。
 * @param {{grid:number[][], gridW:number, gridH:number, tiles:Array<Array<{items?:Array}>>}} bp
 * @returns {Buffer} RGBA，长度 = gridW*gridH*4
 */
export function renderSemanticControlBuffer(bp) {
  const { keys, gridW, gridH } = classifyGridToKeys(bp);
  const buf = Buffer.alloc(gridW * gridH * 4);
  for (let y = 0; y < gridH; y++) {
    for (let x = 0; x < gridW; x++) {
      const color = SEMANTIC_CONTROL_LEGEND[keys[y][x]];
      const i = (y * gridW + x) * 4;
      buf[i] = color[0];
      buf[i + 1] = color[1];
      buf[i + 2] = color[2];
      buf[i + 3] = 255;
    }
  }
  return buf;
}

/**
 * 【桥 mask 层】纯函数：只画「桥跨」——桥=纯白，水=蓝（提供「桥压在水上」的上下文），其余=纯黑。
 * 这是给图像模型的结构权威之一：白色区域就是桥面的精确位置与形状，模型必须在该处把普通道路替换成桥、
 * 让桥横跨蓝色水面并连接两岸；桥形状与 base 语义图逐格一致（同一 keys + 同一膨胀）。
 * @param {{grid:number[][], gridW:number, gridH:number, tiles?:Array}} bp
 * @returns {Buffer} RGBA
 */
export function renderBridgeMaskBuffer(bp) {
  const { keys, gridW, gridH } = classifyGridToKeys(bp);
  const buf = Buffer.alloc(gridW * gridH * 4);
  for (let y = 0; y < gridH; y++) {
    for (let x = 0; x < gridW; x++) {
      const k = keys[y][x];
      const color = k === "bridge" ? LAYER_COLORS.bridge : (k === "water" ? LAYER_COLORS.water : LAYER_COLORS.bg);
      const i = (y * gridW + x) * 4;
      buf[i] = color[0];
      buf[i + 1] = color[1];
      buf[i + 2] = color[2];
      buf[i + 3] = 255;
    }
  }
  return buf;
}

/**
 * 【path skeleton 层】纯函数：只画「连续通路」——road∪bridge=黄（一条连续可走路径），水=蓝，其余=黑。
 * 让模型看清 road→bridge→road 是一条不间断的通路：黄色路径跨过蓝色水面的那一段就是桥。
 * @param {{grid:number[][], gridW:number, gridH:number, tiles?:Array}} bp
 * @returns {Buffer} RGBA
 */
export function renderPathNetworkBuffer(bp) {
  const { keys, gridW, gridH } = classifyGridToKeys(bp);
  const buf = Buffer.alloc(gridW * gridH * 4);
  for (let y = 0; y < gridH; y++) {
    for (let x = 0; x < gridW; x++) {
      const k = keys[y][x];
      const color = (k === "road" || k === "bridge") ? LAYER_COLORS.path : (k === "water" ? LAYER_COLORS.water : LAYER_COLORS.bg);
      const i = (y * gridW + x) * 4;
      buf[i] = color[0];
      buf[i + 1] = color[1];
      buf[i + 2] = color[2];
      buf[i + 3] = 255;
    }
  }
  return buf;
}

// tiles 是 n×n（每格 blk×blk），gridW = n*blk → blk = gridW / tiles.length。
function deriveBlkFromGrid(gridW, tiles) {
  const n = tiles.length || 1;
  return Math.round(gridW / n);
}

// sharp-DI PNG 包装工厂：把任一「buffer 构建器」的 RAW RGBA 编码为 PNG。
async function toPng(bp, buildBuffer, opts = {}) {
  const deps = opts.deps || {};
  const sharp = deps.sharp || (await import("sharp")).default;
  const buf = buildBuffer(bp);
  return sharp(buf, { raw: { width: bp.gridW, height: bp.gridH, channels: 4 } }).png().toBuffer();
}

/**
 * sharp-DI 包装：base 语义图 PNG。
 * @param {{grid:number[][], gridW:number, gridH:number, tiles:Array}} bp
 * @param {{deps?:{sharp?:Function}}} [opts]
 * @returns {Promise<Buffer>} PNG 字节
 */
export async function renderSemanticControlPng(bp, opts = {}) {
  return toPng(bp, renderSemanticControlBuffer, opts);
}

/** sharp-DI 包装：桥 mask PNG。 */
export async function renderBridgeMaskPng(bp, opts = {}) {
  return toPng(bp, renderBridgeMaskBuffer, opts);
}

/** sharp-DI 包装：path skeleton PNG。 */
export async function renderPathNetworkPng(bp, opts = {}) {
  return toPng(bp, renderPathNetworkBuffer, opts);
}
