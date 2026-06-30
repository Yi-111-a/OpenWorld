// generators/map/src/grid-layout-review.mjs
// WX-GEN-REQ-014 — 全局布局「去棋盘 / 空间层级 / 可玩」结构化评分。纯函数，无 IO/随机/挂钟。
//
// 度量（高=越像棋盘/越差）：
//   · centeredPortalRatio   portal 落在边中点 ±tol 的比例（低 = 出口偏心多样）
//   · roadAxisDominance     道路边近水平/垂直比例（低 = 弯路/斜路多）
//   · tileBoundaryRoadRatio 道路格压在 tile 内部边界线上的比例（低 = 路不沿分块边界铺）
//   · enabledAdjacencyRatio 启用的内部边界 / 全部内部边界（应 <1：非全邻接；>下限：仍连通）
//   · loopCount / major / secondary / footpath / crossTileRoad / landmark / cluster
// pass：连通 且 checkerboardScore ≤ 阈值 且各硬门通过。阈值随样例标定（非照搬）。

import { T } from "./grid-content.mjs";

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const isRoad = (v) => v === T.ROAD || v === T.BRIDGE;

const DEFAULT_THRESHOLDS = Object.freeze({
  centeredPortalRatio: 0.5,
  roadAxisDominance: 0.7,
  tileBoundaryRoadRatio: 0.12,
  enabledAdjacencyMax: 0.95, // 不应全邻接
  enabledAdjacencyMin: 0.2,  // 但要够连通
  minLoopCount: 1,
  checkerboardScore: 0.5,
});

export function reviewGlobalLayout(bp, opts = {}) {
  const TH = { ...DEFAULT_THRESHOLDS, ...(opts.thresholds || {}) };
  const { n, blk, grid, pois, roads, portals, tiles, buildings, connectivity } = bp;
  const HALF = blk >> 1;

  // —— centeredPortalRatio ——
  let centered = 0;
  for (const p of portals) {
    // 沿边界方向坐标在 tile 内的偏移。
    const along = (p.aDir === "E") ? (p.world.y - p.aRow * blk) : (p.world.x - p.aCol * blk);
    if (Math.abs(along - HALF) <= (opts.centerTol ?? 3)) centered++;
  }
  const centeredPortalRatio = portals.length ? centered / portals.length : 0;

  // —— roadAxisDominance（用 POI 端点近轴判定；弯路即便端点近轴也弯，但可拦"满图直角"）——
  let axis = 0;
  for (const e of roads) {
    const a = pois[e.a], b = pois[e.b];
    const dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y);
    if (Math.min(dx, dy) < 4) axis++;
  }
  const roadAxisDominance = roads.length ? axis / roads.length : 0;

  // —— tileBoundaryRoadRatio（道路格压在内部边界线上）——
  let roadCells = 0, boundaryRoad = 0;
  const onBoundary = (i) => {
    for (let k = 1; k < n; k++) { if (i === k * blk || i === k * blk - 1) return true; }
    return false;
  };
  for (let y = 0; y < grid.length; y++) for (let x = 0; x < grid[0].length; x++) {
    if (!isRoad(grid[y][x])) continue;
    roadCells++;
    if (onBoundary(x) || onBoundary(y)) boundaryRoad++;
  }
  const tileBoundaryRoadRatio = roadCells ? boundaryRoad / roadCells : 0;

  // —— enabledAdjacencyRatio ——
  const boundaryKey = (p) => `${Math.min(p.aRow, p.bRow)},${Math.min(p.aCol, p.bCol)}-${Math.max(p.aRow, p.bRow)},${Math.max(p.aCol, p.bCol)}`;
  const enabledBoundaries = new Set(portals.map(boundaryKey));
  const totalInternalBoundaries = 2 * n * (n - 1);
  const enabledAdjacencyRatio = totalInternalBoundaries ? enabledBoundaries.size / totalInternalBoundaries : 0;

  // —— 层级计数 ——
  const cls = (k) => roads.filter((e) => e.cls === k).length;
  const majorRoadCount = cls("main"), secondaryRoadCount = cls("secondary"), footpathCount = cls("footpath");
  const loopCount = Math.max(0, roads.length - Math.max(0, pois.length - 1));
  let crossTileRoad = 0;
  for (const e of roads) {
    const a = pois[e.a], b = pois[e.b];
    if (Math.floor(a.x / blk) !== Math.floor(b.x / blk) || Math.floor(a.y / blk) !== Math.floor(b.y / blk)) crossTileRoad++;
  }
  const landmarkCount = pois.length;
  const clusterCount = (buildings || []).length;

  // —— checkerboardScore（加权 badness）——
  const checkerboardScore = clamp01(
    0.35 * clamp01(centeredPortalRatio) +
    0.30 * clamp01(roadAxisDominance) +
    0.35 * clamp01(tileBoundaryRoadRatio * 6),
  );

  const connectivityOk = !!(connectivity && connectivity.tileTravelAllReachable && connectivity.walkableLargestFraction >= 0.5);
  const playabilityScore = connectivityOk ? clamp01(0.6 + 0.4 * (1 - checkerboardScore)) : 0.2;

  // —— 硬门 ——
  const issues = [];
  if (!connectivityOk) issues.push("CONNECTIVITY");
  if (centeredPortalRatio > TH.centeredPortalRatio) issues.push("CENTERED_PORTALS");
  if (roadAxisDominance > TH.roadAxisDominance) issues.push("AXIS_DOMINANT_ROADS");
  if (tileBoundaryRoadRatio > TH.tileBoundaryRoadRatio) issues.push("ROAD_ON_TILE_BOUNDARY");
  if (enabledAdjacencyRatio > TH.enabledAdjacencyMax) issues.push("ALL_ADJACENT");
  if (enabledAdjacencyRatio < TH.enabledAdjacencyMin) issues.push("TOO_DISCONNECTED");
  if (loopCount < TH.minLoopCount) issues.push("NO_LOOP");
  if (checkerboardScore > TH.checkerboardScore) issues.push("CHECKERBOARD");

  return {
    connectivity: connectivityOk,
    enabledAdjacencyRatio: round(enabledAdjacencyRatio),
    centeredPortalRatio: round(centeredPortalRatio),
    roadAxisDominance: round(roadAxisDominance),
    tileBoundaryRoadRatio: round(tileBoundaryRoadRatio),
    majorRoadCount, secondaryRoadCount, footpathCount,
    loopCount, crossTileRoad, landmarkCount, clusterCount,
    portalCount: portals.length,
    checkerboardScore: round(checkerboardScore),
    playabilityScore: round(playabilityScore),
    pass: issues.length === 0,
    issues,
  };
}

function round(v) { return Math.round(v * 1000) / 1000; }
