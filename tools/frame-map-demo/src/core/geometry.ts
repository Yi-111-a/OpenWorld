// 纯几何：tile 坐标模型 / 重叠分段 / 向外扩展 / 邻居相交 / 模板偏移 / 导出边界。
// 全部纯函数、确定性、无 DOM/canvas，可在 node vitest 直接测。
// 等价复刻自 FrameRonin MapStitch 的做法（该项目无 LICENSE，故为按公开算法的净室重写，非拷贝）：
//   segmentSize = size / (count − (count−1)·r)，step = segmentSize·(1−r)，末段贴齐远边。
//   扩展 tile 为正方形，边长 = 沿边分段长；重叠深度 = overlap·边长。

import type { MapTile, Segment, PixelRect, TileRectSpec, Direction } from "./types";

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** 坐标规范化：toFixed(4) 去尾零、-0 归一为 0，避免浮点漂移导致同位置重复 tile。 */
export function normalizeCoord(n: number): string {
  let s = n.toFixed(4);
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  if (s === "-0") s = "0";
  return s;
}

/** 规范化 tile key："x,y"。同一（量化后）位置 → 同一 key（用于去重）。 */
export function tileKey(x: number, y: number): string {
  return `${normalizeCoord(x)},${normalizeCoord(y)}`;
}

/**
 * 把 [start, start+size] 均分为 count 段等长、互相重叠 overlapRatio 的子段。
 * count≤1 时原样返回整段（重叠退化为恒等）。末段贴齐远边以消除浮点累积误差。
 */
export function splitSegments(start: number, size: number, count: number, overlapRatio: number): Segment[] {
  if (count <= 1) return [{ start, size }];
  const r = clamp(overlapRatio, 0, 0.95);
  const segmentSize = size / (count - (count - 1) * r);
  const step = segmentSize * (1 - r);
  const segs: Segment[] = [];
  for (let i = 0; i < count; i++) {
    const s = i === count - 1 ? start + size - segmentSize : start + i * step;
    segs.push({ start: s, size: segmentSize });
  }
  return segs;
}

/**
 * 从 origin 向四周生成一圈扩展 tile（正方形）。split∈{4,8,12}，count=split/4=每边细分数。
 * 返回顺序：每个水平分段的 [TOP, BOTTOM]，随后每个垂直分段的 [RIGHT, LEFT]。
 */
export function expansionTilesFrom(origin: TileRectSpec, split: number, hOverlap: number, vOverlap: number): TileRectSpec[] {
  const count = Math.max(1, Math.round(split / 4));
  const oh = clamp(hOverlap, 0, 0.95);
  const ov = clamp(vOverlap, 0, 0.95);
  const H = splitSegments(origin.x, origin.width, count, hOverlap);
  const V = splitSegments(origin.y, origin.height, count, vOverlap);
  const out: TileRectSpec[] = [];
  for (const seg of H) {
    const s = seg.size;
    out.push({ x: seg.start, y: origin.y - s * (1 - ov), width: s, height: s });               // TOP
    out.push({ x: seg.start, y: origin.y + origin.height - s * ov, width: s, height: s });      // BOTTOM
  }
  for (const seg of V) {
    const s = seg.size;
    out.push({ x: origin.x + origin.width - s * oh, y: seg.start, width: s, height: s });       // RIGHT
    out.push({ x: origin.x - s * (1 - oh), y: seg.start, width: s, height: s });                // LEFT
  }
  return out;
}

/**
 * 单方向扩展（UI 的 上/下/左/右 按钮用）：正方形 tile，边长=沿边维度，重叠深度=overlap·边长。
 * 上/下 沿边=origin.width；左/右 沿边=origin.height。
 */
export function expansionTileInDirection(origin: TileRectSpec, dir: Direction, hOverlap: number, vOverlap: number): TileRectSpec {
  const oh = clamp(hOverlap, 0, 0.95);
  const ov = clamp(vOverlap, 0, 0.95);
  const w = origin.width, h = origin.height;
  switch (dir) {
    case "up":    return { x: origin.x, y: origin.y - w * (1 - ov), width: w, height: w };
    case "down":  return { x: origin.x, y: origin.y + h - w * ov, width: w, height: w };
    case "right": return { x: origin.x + w - h * oh, y: origin.y, width: h, height: h };
    case "left":  return { x: origin.x - h * (1 - oh), y: origin.y, width: h, height: h };
  }
}

/** origin 非中心时，剔除「朝中心(0,0)回缩」的扩展 tile，只保留向外生长的。 */
export function isOutwardExpansionTile(origin: TileRectSpec, candidate: TileRectSpec): boolean {
  if (origin.x > 0 && candidate.x < origin.x) return false;
  if (origin.x < 0 && candidate.x > origin.x) return false;
  if (origin.y > 0 && candidate.y < origin.y) return false;
  if (origin.y < 0 && candidate.y > origin.y) return false;
  return true;
}

/** 世界单位矩形（用于相交判定，平移无关，故不需 min 偏移）。 */
export function unitRect(t: TileRectSpec) {
  return { left: t.x, top: t.y, right: t.x + t.width, bottom: t.y + t.height };
}

/** 两 tile 是否重叠（严格 AABB，边缘相接不算重叠）。 */
export function tilesIntersect(a: TileRectSpec, b: TileRectSpec): boolean {
  const ra = unitRect(a), rb = unitRect(b);
  return ra.left < rb.right && ra.right > rb.left && ra.top < rb.bottom && ra.bottom > rb.top;
}

/** 目标 tile 的所有「已完成」相交邻居（用于生成 overlap 模板）。 */
export function findTemplateNeighbors(target: MapTile, tiles: MapTile[]): MapTile[] {
  return tiles.filter((t) => t.id !== target.id && t.status === "complete" && !!t.imageUrl && tilesIntersect(t, target));
}

/**
 * 邻居像素在「目标 tile 本地画布」中的绘制偏移与尺寸（像素）。
 * offset = 相对差 × unit（min 偏移相减抵消，故只需相对差）。
 */
export function templateLayerOffset(target: TileRectSpec, neighbor: TileRectSpec, unitW: number, unitH: number) {
  return {
    offsetX: Math.round((neighbor.x - target.x) * unitW),
    offsetY: Math.round((neighbor.y - target.y) * unitH),
    drawWidth: Math.round(neighbor.width * unitW),
    drawHeight: Math.round(neighbor.height * unitH),
  };
}

/** 目标 tile 的本地画布像素尺寸（最小 1）。 */
export function tilePixelSize(t: TileRectSpec, unitW: number, unitH: number) {
  return { width: Math.max(1, Math.round(t.width * unitW)), height: Math.max(1, Math.round(t.height * unitH)) };
}

/** 全部 tile 的世界单位边界（正确处理负坐标）。 */
export function computeBounds(tiles: TileRectSpec[]) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const t of tiles) {
    if (t.x < minX) minX = t.x;
    if (t.y < minY) minY = t.y;
    if (t.x + t.width > maxX) maxX = t.x + t.width;
    if (t.y + t.height > maxY) maxY = t.y + t.height;
  }
  if (!isFinite(minX)) { minX = minY = 0; maxX = maxY = 0; }
  return { minX, minY, maxX, maxY };
}

/** tile 在拼接大图中的像素矩形（含负坐标 → 以 min 归零重基）。 */
export function tileRect(t: TileRectSpec, unitW: number, unitH: number, minX: number, minY: number): PixelRect {
  const left = Math.round((t.x - minX) * unitW);
  const top = Math.round((t.y - minY) * unitH);
  const width = Math.max(1, Math.round(t.width * unitW));
  const height = Math.max(1, Math.round(t.height * unitH));
  return { left, top, width, height, right: left + width, bottom: top + height };
}
