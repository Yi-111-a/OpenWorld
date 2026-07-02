// generators/map/src/ground-detail-density.mjs
// WX-GEN-REQ-014（地面装饰密度场）—— 纯确定性，无 sharp / 无 IO / 无 Math.random / 无 Date。
//
// 目的：为后续「AI 出图/描述」提供一个 per-world-cell 的「装饰密度」标量场（0..1），
//   让贴图/提示词阶段能用文字告诉出图模型「这块该多热闹/多干净」——
//   路边/建筑旁保持整洁（低密度），深林内部杂物丛生（高密度），开阔草地中等偏低，
//   园林类 tile 中等偏高但「有序」（不同于野林的「杂乱」高密度）。
//
// 密度本身不是噪声源：它是「到最近结构/道路的距离」+「tile.kind/地形」的平滑函数；
// 唯一引入的空间变化（园林区域的轻微地域起伏）复用 grid-terrain.mjs 现成的 valueNoise/fbm，
// 不新增随机源 —— 保证「同输入同字节」。
//
// 输入：grid-global-blueprint.mjs 的 `bp` 产物（或结构等价的最小 fixture）：
//   { n, blk, gridW, gridH, grid: number[][], tiles: Array<Array<{row,col,kind,...}>> }
// 红线：领域无关、纯函数；不做 IO、不写文件、不依赖 sharp。

import { T } from "./grid-content.mjs";
import { fbm } from "./grid-terrain.mjs";

// —— 距离变换的「结构/道路」源集合：真正阻挡通行的建筑体块 + 道路/桥本身。——
// 用 WALL/FLOOR 代表「建筑」（blueprint 里的房屋是 FLOOR 打底 + 可能的 WALL 边框/家具），
// ROAD/BRIDGE 代表道路系统。均按题面要求直接从 bp.grid 扫描，不依赖 roads[] 边列表。
const STRUCTURE_OR_ROAD = new Set([T.WALL, T.FLOOR, T.ROAD, T.BRIDGE]);

// 园林类 kind（题面示例 "garden" 已在本仓库 grid-global-blueprint.mjs 的 areaName/deriveKinds 中出现，
// 即 tile.kind === "garden"；同时兼容旧 KINDS 词表里的 "flower_garden" / "path_garden" 别名）。
const GARDEN_KINDS = new Set(["garden", "flower_garden", "path_garden"]);

// 有界多源 BFS 的搜索半径上限（题面建议 12，超出该距离一律视为「远」）。
const MAX_RADIUS = 12;

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
// 平滑阶跃（smoothstep）：比线性更自然的过渡曲线，避免密度场出现可见硬边。
const smoothstep = (edge0, edge1, x) => {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

/**
 * 多源 BFS：从所有「结构/道路」格同时出发，一次 O(worldW*worldH) 求每格到最近结构/道路的曼哈顿层数。
 * 未在 MAX_RADIUS 内触达的格记为 MAX_RADIUS（视为「远」，不必精确到底 —— 密度场在远处已经饱和平坦）。
 * @returns {Int32Array} 长度 worldW*worldH，值域 [0, MAX_RADIUS]
 */
function boundedDistanceTransform(grid, worldW, worldH) {
  const dist = new Int32Array(worldW * worldH).fill(-1);
  let frontier = [];
  for (let y = 0; y < worldH; y++) {
    const row = grid[y];
    for (let x = 0; x < worldW; x++) {
      if (STRUCTURE_OR_ROAD.has(row[x])) {
        const idx = y * worldW + x;
        dist[idx] = 0;
        frontier.push(idx);
      }
    }
  }
  let radius = 0;
  while (frontier.length && radius < MAX_RADIUS) {
    const next = [];
    for (const idx of frontier) {
      const x = idx % worldW, y = (idx / worldW) | 0;
      const neighbors = [
        [x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1],
      ];
      for (const [nx, ny] of neighbors) {
        if (nx < 0 || ny < 0 || nx >= worldW || ny >= worldH) continue;
        const nidx = ny * worldW + nx;
        if (dist[nidx] !== -1) continue;
        dist[nidx] = radius + 1;
        next.push(nidx);
      }
    }
    frontier = next;
    radius++;
  }
  // 未触达（离所有结构/道路都超过 MAX_RADIUS）的格：钳成 MAX_RADIUS（"远"，密度已饱和）。
  for (let i = 0; i < dist.length; i++) if (dist[i] === -1) dist[i] = MAX_RADIUS;
  return dist;
}

/**
 * 粗标签的 5 档分段阈值（0..1 密度 → 文字档位）。
 * 档位边界选取理由：
 *   <0.20  low          —— 贴结构/道路，须保持整洁（对应规则 1 的谷底）。
 *   <0.40  medium-low   —— 开阔草地基线（对应规则 3）。
 *   <0.60  medium       —— 过渡带 / 一般野地。
 *   <0.78  medium-high  —— 有序园林基线（对应规则 4）。
 *   >=0.78 high         —— 深林内部杂乱丛生（对应规则 2）。
 */
function labelFor(density) {
  if (density < 0.20) return "low";
  if (density < 0.40) return "medium-low";
  if (density < 0.60) return "medium";
  if (density < 0.78) return "medium-high";
  return "high";
}

const LABEL_ZH = {
  low: "低",
  "medium-low": "中等偏低",
  medium: "中等",
  "medium-high": "中等偏高",
  high: "高",
};

/**
 * 计算一份「地面装饰密度」标量场（0..1）+ 每 tile 粗标签 + 可嵌入出图提示词的中文描述。
 * 纯函数：无 IO / 无 sharp / 无 Math.random / 无 Date；同输入必产同输出。
 *
 * @param {{ n:number, blk:number, gridW:number, gridH:number, grid:number[][], tiles:Array<Array<{row:number,col:number,kind:string}>> }} bp
 *   grid-global-blueprint.mjs#buildGlobalWorldBlueprint 的产物（或结构等价的最小 fixture）。
 * @param {{ seed?:number, maxRadius?:number }} [opts]
 *   seed：园林「有序地域起伏」用的 fbm 种子（默认 424242，保持确定性但可被调用方覆盖以避免与其它层撞种子）。
 * @returns {{
 *   grid: Float32Array,                                    // worldH*worldW，行主序展平，值域 [0,1]
 *   worldW: number, worldH: number,
 *   perTileLabel: Record<string, 'low'|'medium-low'|'medium'|'medium-high'|'high'>, // key "row,col"
 *   perTileOrganized: Record<string, boolean>,              // key "row,col"：该 tile 是否「有序」风格（如园林）
 *   densityAt(x:number, y:number): number,                  // 世界坐标 → 0..1 密度（越界返回 0）
 *   describeTile(row:number, col:number): string,           // 短中文描述，供直接嵌入出图提示词
 * }}
 */
export function computeGroundDetailDensity(bp, opts = {}) {
  const { n, blk, grid } = bp;
  const worldW = bp.gridW ?? n * blk;
  const worldH = bp.gridH ?? n * blk;
  const seed = (opts.seed ?? 424242) | 0;
  const tiles = bp.tiles || [];

  const dist = boundedDistanceTransform(grid, worldW, worldH);
  const density = new Float32Array(worldW * worldH);

  // 每 tile 的 kind 查表（避免每格重复索引 tiles[][]）。
  const kindAt = (row, col) => {
    const t = tiles[row] && tiles[row][col];
    return t ? t.kind : "";
  };

  for (let y = 0; y < worldH; y++) {
    for (let x = 0; x < worldW; x++) {
      const idx = y * worldW + x;
      const tileVal = grid[y][x];

      // 规则 5：水 / 桥本身不装饰。
      if (tileVal === T.WATER || tileVal === T.BRIDGE) { density[idx] = 0; continue; }

      const d = dist[idx]; // 到最近结构/道路的距离，0..MAX_RADIUS

      // 规则 1：贴近结构/道路 → 低密度，随距离平滑上升（非硬切）。落地半径取题面建议的 4..6 格。
      // 用 smoothstep(0,6,d) 得到「贴边=0，6 格外=1」的整洁度衰减基线，其余规则在此基线上叠加/覆盖。
      const clearanceRelief = smoothstep(0, 6, d);

      const row = Math.floor(y / blk), col = Math.floor(x / blk);
      const kind = kindAt(row, col);

      let base;
      if (tileVal === T.TREE) {
        // 规则 2：深林（TREE 格）随远离结构/道路而趋向高密度杂乱丛生。
        // d>=8 视为「深林内部」饱和到 high 区间上沿；越靠近路/建筑越被 clearanceRelief 压低。
        const forestCore = smoothstep(2, 8, d); // 2 格内仍受边缘效应，8 格外算深林腹地
        base = 0.35 + forestCore * 0.55; // 基线 0.35(林缘)..0.90(林深处)
      } else if (GARDEN_KINDS.has(kind)) {
        // 规则 4：园林类 tile → 中等偏高但「有序」。用极低频 fbm 做「地域」级的柔和起伏
        // （不是逐格噪声——园林各处密度相近，只在整片区域尺度上有轻微差异，读起来仍是"有序"）。
        const regional = fbm(x * 0.01, y * 0.01, seed + 909, 3); // 低频、慢变化
        base = 0.62 + regional * 0.16; // 0.62..0.78，落在 medium-high 档
      } else if (tileVal === T.GRASS) {
        // 规则 3：开阔草地，远离一切 → 中等偏低（有点质感，不裸不乱）。
        base = 0.24 + smoothstep(3, 10, d) * 0.14; // 0.24..0.38，落在 medium-low 档
      } else {
        // 其它（FLOWER/ROCK/PROP 等既有装饰/家具 tile、或未分类地面）：温和的中间基线，
        // 仍随距离结构远近柔和调整，避免贴墙处显得突兀密集。
        base = 0.30 + smoothstep(0, 8, d) * 0.20;
      }

      // 最终密度 = 基线 * 整洁度衰减（贴结构/道路处统一压低，无论原本属于哪类地面）。
      // WALL/FLOOR/ROAD 自身（d=0）→ clearanceRelief=0 → density=0（结构体块不铺装饰）。
      let v = base * clearanceRelief;

      // 结构/道路格自身：明确钳为 0（不装饰，题面规则 1 的"谷底"）。
      if (STRUCTURE_OR_ROAD.has(tileVal)) v = 0;

      density[idx] = clamp01(v);
    }
  }

  // —— 每 tile 粗标签 + organized 标记（用 tile 中心格代表整个 tile，用于文字档位）。——
  const perTileLabel = {};
  const perTileOrganized = {};
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const cx = c * blk + (blk >> 1);
      const cy = r * blk + (blk >> 1);
      const cxx = Math.min(worldW - 1, cx), cyy = Math.min(worldH - 1, cy);
      const v = density[cyy * worldW + cxx];
      const key = `${r},${c}`;
      perTileLabel[key] = labelFor(v);
      perTileOrganized[key] = GARDEN_KINDS.has(kindAt(r, c));
    }
  }

  const densityAt = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    if (xi < 0 || yi < 0 || xi >= worldW || yi >= worldH) return 0;
    return density[yi * worldW + xi];
  };

  const describeTile = (row, col) => {
    const key = `${row},${col}`;
    const label = perTileLabel[key];
    if (!label) return "";
    const organized = perTileOrganized[key];
    const zh = LABEL_ZH[label];
    if (label === "low") {
      return `该区域装饰密度：${zh}，靠近主路/建筑处保持整洁，不堆杂物。`;
    }
    if (label === "high" && !organized) {
      return `该区域装饰密度：${zh}，远离道路的林间腹地，草木杂物自然丛生、显得野趣杂乱。`;
    }
    if (organized) {
      return `该区域装饰密度：${zh}，属有序布置的园林景致，摆件疏密有致、不显杂乱。`;
    }
    if (label === "medium-low") {
      return `该区域装饰密度：${zh}，开阔草地，略有质感点缀，不裸不乱。`;
    }
    return `该区域装饰密度：${zh}，一般过渡地带，装饰适中。`;
  };

  return { grid: density, worldW, worldH, perTileLabel, perTileOrganized, densityAt, describeTile };
}
