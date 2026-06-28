import { describe, it, expect, vi, afterEach } from "vitest";
import { MapManager } from "../client/src/systems/MapManager.js";

// WX-MAP-REQ-007 / WX-MAP-TEST-007（客户端落点稳定性）——
// 修复前：无服务端 x,y 的角色每次用 Math.random 取点 → 每次穿行重载所有人重洗（集体漂移）。
// 修复后：按角色 id 播种确定性取点 → 同一角色每次回到同一可走格；只有被传送者（有权威 x,y）移动。

const TILE = 32;
const GW = 8;
const GH = 8;

function makeTiled(gw: number, gh: number, tile: number) {
  const data: number[] = [];
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const border = x === 0 || y === 0 || x === gw - 1 || y === gh - 1;
      data.push(border ? 1 : 0); // 0=可走，非0=阻挡
    }
  }
  return {
    tilewidth: tile,
    tileheight: tile,
    width: gw,
    height: gh,
    layers: [{ type: "tilelayer", name: "collision", data }],
  };
}

function newManager(): MapManager {
  const m = new MapManager();
  m.loadFromTiledJSON(makeTiled(GW, GH, TILE));
  return m;
}

describe("MapManager 确定性落点（按角色 id 播种）", () => {
  afterEach(() => vi.restoreAllMocks());

  it("同一角色 id 多次取到同一可走格", () => {
    const m = newManager();
    const a = m.getRandomWalkablePointInLocation("main_area", { seedKey: "npc_a" });
    const b = m.getRandomWalkablePointInLocation("main_area", { seedKey: "npc_a" });
    expect(a).toBeTruthy();
    expect(a).toEqual(b);
    const g = m.pixelToGrid(a!.x, a!.y);
    expect(m.isWalkable(g.gx, g.gy)).toBe(true);
  });

  it("跨场景重建（新 MapManager 加载同一地图）同 id 仍落同格 → 穿行重载不漂移", () => {
    const a = newManager().getRandomWalkablePointInLocation("main_area", { seedKey: "npc_a" });
    const b = newManager().getRandomWalkablePointInLocation("main_area", { seedKey: "npc_a" });
    expect(a).toEqual(b);
  });

  it("播种取点忽略 Math.random（不同随机序列下结果一致）", () => {
    const m = newManager();
    const rnd = vi.spyOn(Math, "random");
    rnd.mockReturnValue(0);
    const a = m.getRandomWalkablePointInLocation("main_area", { seedKey: "npc_x" });
    rnd.mockReturnValue(0.999999);
    const b = m.getRandomWalkablePointInLocation("main_area", { seedKey: "npc_x" });
    expect(a).toEqual(b);
  });

  it("一批角色的落点稳定：重算（模拟穿行重载后其余人重建）与首次完全一致，且非全部塌缩到同一格", () => {
    const m = newManager();
    const ids = ["alice", "bob", "carol", "dave"];
    const before = ids.map((id) => m.getRandomWalkablePointInLocation("main_area", { seedKey: id }));
    const after = ids.map((id) => m.getRandomWalkablePointInLocation("main_area", { seedKey: id }));
    expect(after).toEqual(before);
    const uniq = new Set(before.map((p) => `${p!.x},${p!.y}`));
    expect(uniq.size).toBeGreaterThan(1);
  });

  it("无 seedKey 时仍返回可走点（保留既有非播种行为，不破坏 Phase 1）", () => {
    const m = newManager();
    const p = m.getRandomWalkablePointInLocation("main_area");
    expect(p).toBeTruthy();
    const g = m.pixelToGrid(p!.x, p!.y);
    expect(m.isWalkable(g.gx, g.gy)).toBe(true);
  });
});
