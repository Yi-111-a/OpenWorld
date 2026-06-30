// generators/map/src/seam-core.mjs
// WX-MAP-REQ-009 (扩展：N×N 共享接缝/overlap 几何核心，FrameRonin 式)
//
// 纯几何 / 掩码核心：无 `import sharp`、无 IO、同步（除非另注）。可在根 vitest 下无原生二进制运行。
// 决定论保证：本文件禁止 Date.now / Math.random。
//
// 设计要点（FrameRonin 共享接缝）：
//   - center-out BFS 生成顺序：从九宫格中心向外逐环展开，先正交后对角；每个目标块以**已生成邻块**为条件参考。
//   - overlap band：相邻块之间保留一条窄重叠带（占边长 10%–25%，默认 15%），生成时把邻块那条带贴入当前块，
//     生成后用掩码把"受保护像素"（来自邻块的重叠区）逐字节复原，从而保证接缝两侧逐像素一致（所见即所走）。
//   - feather：可选地把重叠掩码向内收一圈（仅腐蚀非结构边缘），保护 portal / 路心 / 硬边界不被腐蚀。
//
// 注意：legacy `seamGenerationOrder()`（2×2 冻结契约）仍在 seam-conditioning.mjs，本文件 `gridSeamGenerationOrder`
// 是**独立的新函数**，二者互不依赖。

/** 块 id（与 quad-world-runner 的 quadId 同构：`q_<row>_<col>`）。 */
export function tileId(row, col) {
  return `q_${row}_${col}`;
}

/** 方位 → 对边。若邻块在本块的 WEST，则参考邻块的 EAST 边；以此类推。 */
export const OPPOSITE = { north: "south", south: "north", east: "west", west: "east" };

/**
 * N×N center-out BFS 生成顺序 + 每块"已生成正交邻块"（含取邻块哪条边做参考）。
 *
 * 排序键（升序元组）：
 *   ringChebyshev = max(|r-cr|, |c-cc|)
 *   isCorner      = (|r-cr|===ring && |c-cc|===ring) ? 1 : 0   // 同环内角块排在正交块之后
 *   manhattan     = |r-cr| + |c-cc|
 *   row, col
 * 邻块检查固定顺序 ['west','north','east','south']，仅取**在界内且已生成**者；
 * dir = 邻块相对目标块的方位，neighborEdgeSide = OPPOSITE[dir]（取邻块朝向本块的边）。
 * first=true 仅种子（其 neighbors=[]）。
 *
 * @param {number} [n=3]
 * @returns {Array<{ id:string, row:number, col:number, first:boolean,
 *   neighbors:Array<{ id:string, dir:string, neighborEdgeSide:string }> }>}
 */
export function gridSeamGenerationOrder(n = 3) {
  const cr = Math.floor((n - 1) / 2);
  const cc = Math.floor((n - 1) / 2);

  const cells = [];
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      const dr = Math.abs(r - cr);
      const dc = Math.abs(c - cc);
      const ring = Math.max(dr, dc);
      const isCorner = dr === ring && dc === ring ? 1 : 0;
      const manhattan = dr + dc;
      cells.push({ r, c, ring, isCorner, manhattan });
    }
  }
  cells.sort((a, b) => {
    if (a.ring !== b.ring) return a.ring - b.ring;
    if (a.isCorner !== b.isCorner) return a.isCorner - b.isCorner;
    if (a.manhattan !== b.manhattan) return a.manhattan - b.manhattan;
    if (a.r !== b.r) return a.r - b.r;
    return a.c - b.c;
  });

  // 正交邻块检查固定顺序：west, north, east, south。
  const dirs = [
    { dir: "west", dr: 0, dc: -1 },
    { dir: "north", dr: -1, dc: 0 },
    { dir: "east", dr: 0, dc: 1 },
    { dir: "south", dr: 1, dc: 0 },
  ];

  const visited = new Set();
  const out = [];
  for (const cell of cells) {
    const { r, c } = cell;
    const neighbors = [];
    for (const { dir, dr, dc } of dirs) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr < 0 || nr >= n || nc < 0 || nc >= n) continue;
      const nid = tileId(nr, nc);
      if (!visited.has(nid)) continue;
      neighbors.push({ id: nid, dir, neighborEdgeSide: OPPOSITE[dir] });
    }
    out.push({ id: tileId(r, c), row: r, col: c, first: visited.size === 0, neighbors });
    visited.add(tileId(r, c));
  }
  return out;
}

/** 单块在整图中的像素矩形（行主序，原点左上）。 */
export function tileRect(row, col, { tileW, tileH }) {
  return {
    id: tileId(row, col),
    row,
    col,
    left: col * tileW,
    top: row * tileH,
    width: tileW,
    height: tileH,
  };
}

/** N×N 全部块矩形（行主序数组）。 */
export function gridRects(n, dims) {
  const out = [];
  for (let row = 0; row < n; row += 1) {
    for (let col = 0; col < n; col += 1) {
      out.push(tileRect(row, col, dims));
    }
  }
  return out;
}

/**
 * 解析 overlap 比例：显式 opt（number）→ 否则 env WX_SEAM_OVERLAP → 否则默认 0.15；夹到 [0.10, 0.25]。
 * @param {number|undefined} opt
 * @returns {number}
 */
export function resolveOverlapFraction(opt) {
  let frac;
  if (typeof opt === "number" && Number.isFinite(opt)) {
    frac = opt;
  } else {
    const env = parseFloat(process.env.WX_SEAM_OVERLAP);
    frac = Number.isFinite(env) ? env : 0.15;
  }
  if (frac < 0.1) return 0.1;
  if (frac > 0.25) return 0.25;
  return frac;
}

/**
 * 计算某邻块方向上的重叠带几何（srcRect=从邻块取，dstRect=贴入本块）。
 * east/west 取垂直窄条（宽 band、高 H）；north/south 取水平窄条（宽 W、高 band）。
 * @param {{width:number,height:number}} targetRect
 * @param {{width:number,height:number}} neighborRect
 * @param {"north"|"south"|"east"|"west"} dir   邻块相对本块的方位
 * @param {{ overlapFraction?: number }} [opts]
 * @returns {{ dir:string, neighborEdgeSide:string, bandPx:number,
 *   srcRect:{left:number,top:number,width:number,height:number},
 *   dstRect:{left:number,top:number,width:number,height:number} }}
 */
export function overlapBand(targetRect, neighborRect, dir, { overlapFraction } = {}) {
  const frac = resolveOverlapFraction(overlapFraction);
  const W = targetRect.width;
  const H = targetRect.height;
  const nW = neighborRect.width;
  const nH = neighborRect.height;

  let band;
  let srcRect;
  let dstRect;
  if (dir === "west") {
    band = Math.max(1, Math.round(W * frac));
    srcRect = { left: nW - band, top: 0, width: band, height: H };
    dstRect = { left: 0, top: 0, width: band, height: H };
  } else if (dir === "east") {
    band = Math.max(1, Math.round(W * frac));
    srcRect = { left: 0, top: 0, width: band, height: H };
    dstRect = { left: W - band, top: 0, width: band, height: H };
  } else if (dir === "north") {
    band = Math.max(1, Math.round(H * frac));
    srcRect = { left: 0, top: nH - band, width: W, height: band };
    dstRect = { left: 0, top: 0, width: W, height: band };
  } else if (dir === "south") {
    band = Math.max(1, Math.round(H * frac));
    srcRect = { left: 0, top: 0, width: W, height: band };
    dstRect = { left: 0, top: H - band, width: W, height: band };
  } else {
    throw new Error(`overlapBand: 未知方位 ${dir}`);
  }
  return { dir, neighborEdgeSide: OPPOSITE[dir], bandPx: band, srcRect, dstRect };
}

/**
 * 把 alpha 平面二值化为 0|255（>threshold → 255）。
 * @param {Uint8Array|number[]} alpha
 * @param {{ threshold?: number }} [opts]
 * @returns {Uint8Array}
 */
export function binarizeMask(alpha, { threshold = 8 } = {}) {
  const out = new Uint8Array(alpha.length);
  for (let i = 0; i < alpha.length; i += 1) {
    out[i] = alpha[i] > threshold ? 255 : 0;
  }
  return out;
}

/**
 * 用掩码把"受保护像素"（来自邻块重叠区）逐字节复原到生成图上。
 * generated/overlap/mask 各为 {data:Buffer, width, height}；掩码用其 alpha 通道判定。
 * 受保护（mask alpha > threshold）→ 从 overlap 整像素（channels 字节）复制到 out；否则保留 generated。
 * 逐字节复原，无任何算术/混合；绝不修改入参。
 *
 * @param {{data:Buffer,width:number,height:number}} generated
 * @param {{data:Buffer,width:number,height:number}} overlap
 * @param {{data:Buffer,width:number,height:number}} mask
 * @param {{ threshold?: number, channels?: number }} [opts]
 * @returns {{ data: Buffer, changed: number }}
 */
export function restoreProtectedRaw(generated, overlap, mask, { threshold = 8, channels = 4 } = {}) {
  const out = Buffer.from(generated.data); // 拷贝，绝不改入参
  const pixels = generated.width * generated.height;
  let changed = 0;
  const aIdx = channels - 1;
  for (let p = 0; p < pixels; p += 1) {
    const base = p * channels;
    if (mask.data[base + aIdx] > threshold) {
      for (let k = 0; k < channels; k += 1) {
        out[base + k] = overlap.data[base + k];
      }
      changed += 1;
    }
  }
  return { data: out, changed };
}

/**
 * 把二值带掩码（0|255）向内收 featherPx 圈（仅腐蚀边缘，保护结构）。
 * 每圈：255 像素若有 ≥1 个正交 4-邻 ==0，且 protectMask 未标记（null 或 protectMask[idx]!==1），则置 0。
 * 返回新的 Uint8Array（不改入参），输出严格 0|255。
 *
 * @param {Uint8Array} binaryMask
 * @param {number} w
 * @param {number} h
 * @param {{ featherPx?: number, protectMask?: (Uint8Array|number[]|null) }} [opts]
 * @returns {Uint8Array}
 */
export function featherBandMask(binaryMask, w, h, { featherPx = 1, protectMask = null } = {}) {
  let cur = Uint8Array.from(binaryMask);
  for (let pass = 0; pass < featherPx; pass += 1) {
    const next = Uint8Array.from(cur);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = y * w + x;
        if (cur[idx] !== 255) continue;
        if (protectMask && protectMask[idx] === 1) continue;
        // 正交 4-邻，越界视为 0（图像边缘也会被腐蚀）。
        const up = y > 0 ? cur[idx - w] : 0;
        const down = y < h - 1 ? cur[idx + w] : 0;
        const left = x > 0 ? cur[idx - 1] : 0;
        const right = x < w - 1 ? cur[idx + 1] : 0;
        if (up === 0 || down === 0 || left === 0 || right === 0) {
          next[idx] = 0;
        }
      }
    }
    cur = next;
  }
  return cur;
}
