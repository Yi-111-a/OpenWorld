import { describe, it, expect } from "vitest";
import {
  normalizeWorldToMaps,
  isMapGraphConnected,
  type MapGraphEdge,
} from "../server/src/types/map.js";

// WX-MAP-REQ-003 / WX-MAP-TEST-003 — 多图数据模型 + 旧单图向后兼容规整。

describe("normalizeWorldToMaps：旧单图向后兼容", () => {
  it("旧版 world.json（无 maps[]）规整为 maps:[一张]，内容不丢、mapGraph 为空", () => {
    const oldWorld = {
      worldName: "汴京夜肆",
      locations: [
        { id: "main_area", name: "主区域", adjacentLocations: ["pawn_shop"], objects: [] },
        { id: "pawn_shop", name: "当铺", adjacentLocations: ["main_area"], objects: [] },
      ],
      mainAreaPoints: [{ id: "p1", name: "p1", x: 100, y: 100, adjacentPointIds: [] }],
      worldSize: { width: 2752, height: 1536, tileSize: 8 },
    };

    const view = normalizeWorldToMaps(oldWorld);

    expect(view.maps).toHaveLength(1);
    expect(view.mapGraph).toEqual([]);
    const map = view.maps[0];
    expect(map.name).toBe("汴京夜肆");
    expect(map.locations.map((l) => l.id)).toEqual(["main_area", "pawn_shop"]);
    expect(map.mainAreaPoints).toHaveLength(1);
    expect(map.worldSize?.width).toBe(2752);
    // 单图世界恒为连通。
    expect(isMapGraphConnected(view.maps.map((m) => m.id), view.mapGraph)).toBe(true);
  });
});

describe("normalizeWorldToMaps：新版多图", () => {
  const twoMapWorld = {
    worldName: "汴京",
    maps: [
      {
        id: "main_street",
        name: "主街",
        locations: [{ id: "main_area", name: "主街", adjacentLocations: [], objects: [] }],
        mainAreaPoints: [{ id: "m1", name: "m1", x: 50, y: 50, adjacentPointIds: [] }],
        worldSize: { width: 2000, height: 1200, tileSize: 8 },
        assets: { tmj: "map/main_street/06-final.tmj" },
      },
      {
        id: "yamen",
        name: "衙门",
        locations: [{ id: "main_area", name: "衙门", adjacentLocations: ["main_hall"], objects: [] }],
        mainAreaPoints: [{ id: "y1", name: "y1", x: 60, y: 60, adjacentPointIds: [] }],
        worldSize: { width: 1600, height: 1000, tileSize: 8 },
      },
    ],
    mapGraph: [
      { fromMapId: "main_street", toMapId: "yamen", fromSide: "north", toSide: "south", name: "通往衙门的街口" },
      { fromMapId: "yamen", toMapId: "main_street", fromSide: "south", toSide: "north", name: "衙门大门" },
    ],
  };

  it("暴露 2 个 map，各自 locations/worldSize/assets 保留", () => {
    const view = normalizeWorldToMaps(twoMapWorld);
    expect(view.maps.map((m) => m.id)).toEqual(["main_street", "yamen"]);
    expect(view.maps[0].assets.tmj).toBe("map/main_street/06-final.tmj");
    expect(view.maps[1].worldSize?.width).toBe(1600);
    expect(view.mapGraph).toHaveLength(2);
  });

  it("mapGraph 连通 → 从起始图可达所有图", () => {
    const view = normalizeWorldToMaps(twoMapWorld);
    expect(isMapGraphConnected(view.maps.map((m) => m.id), view.mapGraph)).toBe(true);
  });

  it("过滤悬空端点与自环边", () => {
    const view = normalizeWorldToMaps({
      worldName: "x",
      maps: [
        { id: "a", name: "A", locations: [], mainAreaPoints: [], worldSize: null },
        { id: "b", name: "B", locations: [], mainAreaPoints: [], worldSize: null },
      ],
      mapGraph: [
        { fromMapId: "a", toMapId: "ghost" }, // 悬空 → 丢弃
        { fromMapId: "a", toMapId: "a" }, // 自环 → 丢弃
        { fromMapId: "a", toMapId: "b" }, // 保留
      ],
    });
    expect(view.mapGraph).toEqual([{ fromMapId: "a", toMapId: "b" }]);
  });
});

describe("isMapGraphConnected：负向", () => {
  it("两图无边 → 不连通", () => {
    const edges: MapGraphEdge[] = [];
    expect(isMapGraphConnected(["a", "b"], edges)).toBe(false);
  });

  it("三图缺一条 → 不连通（孤岛地图）", () => {
    const edges: MapGraphEdge[] = [{ fromMapId: "a", toMapId: "b" }];
    expect(isMapGraphConnected(["a", "b", "c"], edges)).toBe(false);
  });
});
