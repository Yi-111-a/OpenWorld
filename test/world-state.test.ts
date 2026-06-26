import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { initDatabase, closeDb } from "../server/src/store/db.js";
import {
  initWorldState,
  getObjectsByLocation,
  getObjectState,
  getAllObjectStates,
  getGlobalState,
  setGlobalState,
  addUserToObject,
} from "../server/src/store/world-state-store.js";

// WX-HARNESS-REQ-002 / WX-HARNESS-TEST-002 — 世界状态 store 现状行为测试。
// 用内存 SQLite，验证 initWorldState 后按 location 查询对象。只读现状，不改逻辑。

const locations: any[] = [
  {
    id: "plaza",
    name: "广场",
    adjacentLocations: ["hall"],
    objects: [
      { id: "well", locationId: "plaza", defaultState: "available", interactions: [] },
      { id: "bench", locationId: "plaza", defaultState: "available", interactions: [] },
    ],
  },
  {
    id: "hall",
    name: "大厅",
    adjacentLocations: ["plaza"],
    objects: [
      { id: "altar", locationId: "hall", defaultState: "available", interactions: [] },
    ],
  },
];

describe("world-state-store: 初始化与查询", () => {
  beforeAll(() => {
    initDatabase(":memory:");
    initWorldState(locations);
  });

  afterAll(() => {
    closeDb();
  });

  it("initWorldState 为每个 location 的对象建状态", () => {
    expect(getAllObjectStates()).toHaveLength(3);
  });

  it("getObjectsByLocation 只返回该 location 的对象", () => {
    const plaza = getObjectsByLocation("plaza").map((o) => o.objectId).sort();
    expect(plaza).toEqual(["bench", "well"]);
    expect(getObjectsByLocation("hall").map((o) => o.objectId)).toEqual(["altar"]);
  });

  it("getObjectState 返回默认状态与空使用者列表", () => {
    const well = getObjectState("well");
    expect(well.locationId).toBe("plaza");
    expect(well.state).toBe("available");
    expect(well.currentUsers).toEqual([]);
  });

  it("addUserToObject 写入并能读回使用者", () => {
    addUserToObject("well", "alice");
    addUserToObject("well", "alice"); // 幂等：不重复
    expect(getObjectState("well").currentUsers).toEqual(["alice"]);
  });

  it("全局状态：initWorldState 写入初始键，setGlobalState 可改写", () => {
    expect(getGlobalState("current_day")).toBe("1");
    expect(getGlobalState("current_tick")).toBe("0");
    setGlobalState("weather", "rain");
    expect(getGlobalState("weather")).toBe("rain");
    expect(getGlobalState("不存在的键")).toBeNull();
  });
});
