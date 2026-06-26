import { describe, it, expect } from "vitest";
import { resolveTravel } from "../server/src/core/map-travel.js";
import type { MultiMapView } from "../server/src/types/map.js";

// WX-MAP-REQ-007 / WX-MAP-TEST-007（服务端落点）——
// 修复前：resolveTravel 把落点向图内偏移 64px（怕落在返回门即弹回）→ 偏离门点/可能脱离路网。
// 修复后：落点直接用目标图 toPortal（边缘门点，落在路网上），靠客户端到达冷却防"落点即弹回"。

function viewFixture(): MultiMapView {
  return {
    maps: [
      { id: "A", name: "A", locations: [], mainAreaPoints: [], worldSize: { width: 1000, height: 1000, tileSize: 16, gridWidth: 62, gridHeight: 62 }, assets: {} },
      { id: "B", name: "B", locations: [], mainAreaPoints: [{ id: "p1", name: "p1", x: 500, y: 80, adjacentPointIds: [] }], worldSize: { width: 1000, height: 1000, tileSize: 16, gridWidth: 62, gridHeight: 62 }, assets: {} },
    ],
    mapGraph: [
      { fromMapId: "A", toMapId: "B", fromSide: "north", toSide: "south", toPortal: { x: 504, y: 8 }, fromPortal: { x: 504, y: 992 } },
      { fromMapId: "B", toMapId: "A", fromSide: "south", toSide: "north", toPortal: { x: 504, y: 992 }, fromPortal: { x: 504, y: 8 } },
    ],
  };
}

describe("resolveTravel：落点直接用目标图 toPortal（无人工向内偏移）", () => {
  it("被控角色 A→B：landing 精确等于该边 toPortal", () => {
    const view = viewFixture();
    const r = resolveTravel({ view, currentMapId: "A", toMapId: "B", isControlled: true, viaPortal: true });
    expect(r.ok).toBe(true);
    expect(r.landing).toEqual({ x: 504, y: 8 }); // 直接 toPortal，绝不再 +64 偏移
  });

  it("无 toPortal 时回退到目标图首个 mainAreaPoint", () => {
    const view = viewFixture();
    // 去掉 A→B 的 toPortal，验证回退。
    view.mapGraph[0].toPortal = undefined;
    const r = resolveTravel({ view, currentMapId: "A", toMapId: "B", isControlled: true, viaPortal: true });
    expect(r.ok).toBe(true);
    expect(r.landing).toEqual({ x: 500, y: 80 });
  });
});
