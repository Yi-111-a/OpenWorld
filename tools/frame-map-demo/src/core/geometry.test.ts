import { describe, it, expect } from "vitest";
import {
  tileKey, normalizeCoord, splitSegments, expansionTilesFrom, expansionTileInDirection,
  isOutwardExpansionTile, findTemplateNeighbors, templateLayerOffset,
  tilePixelSize, computeBounds, tileRect,
} from "./geometry";
import type { MapTile } from "./types";
import { emptyFeather } from "./feather";

const complete = (x: number, y: number): MapTile => ({
  id: tileKey(x, y), x, y, width: 1, height: 1, status: "complete", imageUrl: "img", feather: emptyFeather(),
});

describe("tileKey / normalizeCoord — 稳定量化（防浮点重复 tile）", () => {
  it("去尾零 + -0 归一", () => {
    expect(normalizeCoord(0.85)).toBe("0.85");
    expect(normalizeCoord(-0)).toBe("0");
    expect(normalizeCoord(1.7000000001)).toBe("1.7");
    expect(tileKey(0.85, 0)).toBe("0.85,0");
    expect(tileKey(-0.85, 0)).toBe("-0.85,0");
  });
});

describe("splitSegments — 重叠分段几何", () => {
  it("count≤1 → 恒等返回整段", () => {
    expect(splitSegments(0, 1000, 1, 0.15)).toEqual([{ start: 0, size: 1000 }]);
  });
  it("count=2, r=0.15 → S=size/(2-0.15)，末段贴远边，重叠=r·S", () => {
    const segs = splitSegments(0, 1000, 2, 0.15);
    const S = 1000 / (2 - 0.15);
    expect(segs[0].size).toBeCloseTo(S, 6);
    expect(segs[0].start).toBeCloseTo(0, 6);
    expect(segs[1].start).toBeCloseTo(1000 - S, 6);
    const overlap = segs[0].start + segs[0].size - segs[1].start;
    expect(overlap).toBeCloseTo(0.15 * S, 6);
  });
  it("count=3, r=0.15 → step=S·(1-r)", () => {
    const segs = splitSegments(0, 1000, 3, 0.15);
    const S = 1000 / (3 - 2 * 0.15);
    const step = S * (1 - 0.15);
    expect(segs[0].start).toBeCloseTo(0, 6);
    expect(segs[1].start).toBeCloseTo(step, 6);
    expect(segs[2].start).toBeCloseTo(1000 - S, 6); // 末段贴远边
  });
});

describe("expansionTileInDirection — 中心向四方向扩展坐标（测试 1、2）", () => {
  const center = { x: 0, y: 0, width: 1, height: 1 };
  it("overlap=0.15 时四方向坐标精确", () => {
    expect(expansionTileInDirection(center, "up", 0.15, 0.15)).toEqual({ x: 0, y: -0.85, width: 1, height: 1 });
    expect(expansionTileInDirection(center, "down", 0.15, 0.15)).toEqual({ x: 0, y: 0.85, width: 1, height: 1 });
    expect(expansionTileInDirection(center, "right", 0.15, 0.15)).toEqual({ x: 0.85, y: 0, width: 1, height: 1 });
    expect(expansionTileInDirection(center, "left", 0.15, 0.15)).toEqual({ x: -0.85, y: 0, width: 1, height: 1 });
  });
  it("overlap=0 → 紧贴边（无重叠），overlap=0.3 → 重叠更深", () => {
    expect(expansionTileInDirection(center, "right", 0, 0).x).toBeCloseTo(1, 6);       // 贴边
    expect(expansionTileInDirection(center, "right", 0.3, 0.3).x).toBeCloseTo(0.7, 6); // 深叠
  });
});

describe("连续同方向扩展 5 次不重叠错位（测试 3）", () => {
  it("向右每步 +0.85，坐标不漂移", () => {
    let origin = { x: 0, y: 0, width: 1, height: 1 };
    const xs: number[] = [];
    for (let i = 0; i < 5; i++) {
      origin = expansionTileInDirection(origin, "right", 0.15, 0.15);
      xs.push(origin.x);
    }
    expect(xs.map((v) => Number(v.toFixed(4)))).toEqual([0.85, 1.7, 2.55, 3.4, 4.25]);
  });
});

describe("expansionTilesFrom + 向外过滤（测试 4：形成第二/三圈）", () => {
  it("中心整圈 = 4 块，方位正确", () => {
    const ring = expansionTilesFrom({ x: 0, y: 0, width: 1, height: 1 }, 4, 0.15, 0.15);
    expect(ring).toHaveLength(4);
    const keys = ring.map((t) => tileKey(t.x, t.y)).sort();
    expect(keys).toEqual(["-0.85,0", "0,-0.85", "0,0.85", "0.85,0"].sort());
  });
  it("从右侧 tile 整圈扩展：剔除回缩向中心的 LEFT，保留 TOP/BOTTOM/RIGHT（第二圈）", () => {
    const rightTile = { x: 0.85, y: 0, width: 1, height: 1 };
    const ring = expansionTilesFrom(rightTile, 4, 0.15, 0.15).filter((c) => isOutwardExpansionTile(rightTile, c));
    const keys = ring.map((t) => tileKey(t.x, t.y)).sort();
    // LEFT 会落在 x=0（中心），被向外过滤剔除
    expect(keys).not.toContain("0,0");
    expect(keys).toContain("1.7,0");   // RIGHT（第二圈）
    expect(keys).toContain("0.85,0.85"); // BOTTOM（角落）
    expect(keys).toContain("0.85,-0.85"); // TOP（角落）
  });
});

describe("tilesIntersect / findTemplateNeighbors（测试 6、7：相交邻居 + 角落多邻居）", () => {
  it("角落 tile 同时与 中心/右/下 三个已完成邻居相交（≥2）", () => {
    const tiles = [complete(0, 0), complete(0.85, 0), complete(0, 0.85)];
    const corner: MapTile = { id: tileKey(0.85, 0.85), x: 0.85, y: 0.85, width: 1, height: 1, status: "empty", feather: emptyFeather() };
    const neigh = findTemplateNeighbors(corner, tiles);
    expect(neigh.length).toBeGreaterThanOrEqual(2);
    const ids = neigh.map((n) => n.id);
    expect(ids).toContain("0.85,0"); // 右
    expect(ids).toContain("0,0.85"); // 下
  });
  it("只返回 complete 且有图的邻居", () => {
    const empty: MapTile = { id: tileKey(0.85, 0), x: 0.85, y: 0, width: 1, height: 1, status: "empty", feather: emptyFeather() };
    const target: MapTile = { id: tileKey(1.7, 0), x: 1.7, y: 0, width: 1, height: 1, status: "empty", feather: emptyFeather() };
    expect(findTemplateNeighbors(target, [empty])).toHaveLength(0); // 邻居未完成 → 不计
  });
});

describe("templateLayerOffset / tilePixelSize（测试 8、10：模板宽高 + 邻块偏移）", () => {
  const unit = 100;
  it("模板尺寸 = 目标 tile 像素尺寸", () => {
    expect(tilePixelSize({ x: 0.85, y: 0.85, width: 1, height: 1 }, unit, unit)).toEqual({ width: 100, height: 100 });
  });
  it("右邻居画在角落本地画布 (0,-85)，下邻居画在 (-85,0)", () => {
    const corner = { x: 0.85, y: 0.85, width: 1, height: 1 };
    expect(templateLayerOffset(corner, { x: 0.85, y: 0, width: 1, height: 1 }, unit, unit))
      .toEqual({ offsetX: 0, offsetY: -85, drawWidth: 100, drawHeight: 100 });
    expect(templateLayerOffset(corner, { x: 0, y: 0.85, width: 1, height: 1 }, unit, unit))
      .toEqual({ offsetX: -85, offsetY: 0, drawWidth: 100, drawHeight: 100 });
  });
});

describe("computeBounds / tileRect（测试 11：负坐标导出边界）", () => {
  it("负坐标以 min 归零重基", () => {
    const tiles = [{ x: -0.85, y: 0, width: 1, height: 1 }, { x: 0, y: 0, width: 1, height: 1 }, { x: 0, y: 0.85, width: 1, height: 1 }];
    const b = computeBounds(tiles);
    expect(b.minX).toBeCloseTo(-0.85, 6);
    expect(b.maxX).toBeCloseTo(1, 6);
    expect(b.minY).toBeCloseTo(0, 6);
    expect(b.maxY).toBeCloseTo(1.85, 6);
    // 左边 tile 落在 x=0，中心 tile 落在 x=85（=0.85·100）
    expect(tileRect(tiles[0], 100, 100, b.minX, b.minY).left).toBe(0);
    expect(tileRect(tiles[1], 100, 100, b.minX, b.minY).left).toBe(85);
  });
});
