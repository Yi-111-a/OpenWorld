import { describe, it, expect } from "vitest";
// 干净语义控制图（~9-10 纯色，供出图 AI 定位空间大致布局，绝非最终美术）。纯逻辑，无 sharp。
import {
  SEMANTIC_CONTROL_LEGEND,
  classifyTileForControl,
  renderSemanticControlBuffer,
  renderSemanticControlPng,
} from "../generators/map/src/grid-semantic-control.mjs";
import { T } from "../generators/map/src/grid-content.mjs";

describe("grid-semantic-control：classifyTileForControl 映射", () => {
  it("道路/桥分开成独立类别（BRIDGE ≠ ROAD）", () => {
    expect(classifyTileForControl(T.ROAD)).toBe("road");
    expect(classifyTileForControl(T.BRIDGE)).toBe("bridge");
    expect(classifyTileForControl(T.BRIDGE)).not.toBe(classifyTileForControl(T.ROAD));
  });

  it("水/墙映射到期望类别；林/草/花/石统一归并为 ground（绿幕，非结构类别不必精确对位）", () => {
    expect(classifyTileForControl(T.WATER)).toBe("water");
    expect(classifyTileForControl(T.WALL)).toBe("buildingWall");
    expect(classifyTileForControl(T.TREE)).toBe("ground");
    expect(classifyTileForControl(T.GRASS)).toBe("ground");
    expect(classifyTileForControl(T.FLOWER)).toBe("ground");
    expect(classifyTileForControl(T.ROCK)).toBe("ground");
  });

  it("FLOOR 默认→buildingFloor；若为门缺口格(isDoorGap=true)→entrance", () => {
    expect(classifyTileForControl(T.FLOOR, false)).toBe("buildingFloor");
    expect(classifyTileForControl(T.FLOOR)).toBe("buildingFloor"); // 默认 isDoorGap=false
    expect(classifyTileForControl(T.FLOOR, true)).toBe("entrance");
  });

  it("家具(11-20)/摊位/装饰/地标/锚点粗归为 buildingFloor（不发明新类别）", () => {
    const collapsed = [
      T.STALL, T.PROP, T.FURNITURE_SOLID, T.FURNITURE_SOFT, T.COUNTER, T.BED,
      T.FORGE, T.ANVIL, T.SHELF, T.TABLE, T.LANDMARK, T.ANCHOR,
    ];
    for (const v of collapsed) {
      expect(classifyTileForControl(v)).toBe("buildingFloor");
    }
  });

  it("SEMANTIC_CONTROL_LEGEND 恰含 7 个类别，每个都是纯 RGB 三元组", () => {
    const keys = Object.keys(SEMANTIC_CONTROL_LEGEND);
    expect(keys.sort()).toEqual(
      [
        "bridge", "buildingFloor", "buildingWall", "entrance", "ground", "road", "water",
      ].sort(),
    );
    for (const k of keys) {
      const c = (SEMANTIC_CONTROL_LEGEND as any)[k];
      expect(c).toHaveLength(3);
      for (const ch of c) {
        expect(Number.isInteger(ch)).toBe(true);
        expect(ch).toBeGreaterThanOrEqual(0);
        expect(ch).toBeLessThanOrEqual(255);
      }
    }
  });
});

// 手搭一个 16x16 的小 blueprint：混合 GRASS/ROAD/WATER/WALL/FLOOR/TREE + 一个带 door 的建筑 item。
function buildTinyBp() {
  const gridW = 16, gridH = 16;
  const grid: number[][] = Array.from({ length: gridH }, () => new Array(gridW).fill(T.GRASS));

  // 一条竖直道路在 x=8。
  for (let y = 0; y < gridH; y++) grid[y][8] = T.ROAD;
  // 一小片水域。
  for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) grid[y][x] = T.WATER;
  // 一片树林。
  for (let y = 12; y < 16; y++) for (let x = 0; x < 4; x++) grid[y][x] = T.TREE;

  // 一个建筑：局部（tile 内）坐标 x=10,y=4,w=5,h=6；FLOOR 内饰 + WALL 边框；door 在 item bbox 内局部 (x=1,y=5,w=2,h=1)。
  const bw = 5, bh = 6, bx = 10, by = 4;
  for (let yy = 0; yy < bh; yy++) {
    for (let xx = 0; xx < bw; xx++) {
      const isEdge = xx === 0 || yy === 0 || xx === bw - 1 || yy === bh - 1;
      grid[by + yy][bx + xx] = isEdge ? T.WALL : T.FLOOR;
    }
  }
  const door = { x: 1, y: bh - 1, w: 2, h: 1 }; // 门缺口落在南墙上，局部于 item
  // 门缺口格本身必须是 FLOOR（可走缺口），覆盖掉边框 WALL。
  for (let xx = 0; xx < door.w; xx++) grid[by + door.y][bx + door.x + xx] = T.FLOOR;

  // 单 tile（n=1 视角）：tiles 是 1x1，覆盖整个 16x16（blk=16）。
  const tiles = [[{ row: 0, col: 0, items: [{ kind: "building", x: bx, y: by, w: bw, h: bh, tile: T.FLOOR, door }] }]];

  return { gridW, gridH, grid, tiles, doorWorldCells: doorCellsWorld(bx, by, door) };
}

function doorCellsWorld(bx: number, by: number, door: { x: number; y: number; w: number; h: number }) {
  const cells: Array<[number, number]> = [];
  for (let yy = 0; yy < door.h; yy++) {
    for (let xx = 0; xx < door.w; xx++) cells.push([bx + door.x + xx, by + door.y + yy]);
  }
  return cells;
}

describe("grid-semantic-control：renderSemanticControlBuffer", () => {
  it("每像素 RGB 精确匹配某个图例纯色（无抗锯齿/混色）", () => {
    const bp = buildTinyBp();
    const buf = renderSemanticControlBuffer(bp as any);
    expect(buf.length).toBe(bp.gridW * bp.gridH * 4);

    const legendColors = Object.values(SEMANTIC_CONTROL_LEGEND).map((c) => c.join(","));
    for (let y = 0; y < bp.gridH; y++) {
      for (let x = 0; x < bp.gridW; x++) {
        const i = (y * bp.gridW + x) * 4;
        const rgb = `${buf[i]},${buf[i + 1]},${buf[i + 2]}`;
        expect(legendColors, `pixel (${x},${y}) = ${rgb}`).toContain(rgb);
        expect(buf[i + 3]).toBe(255); // 全不透明
      }
    }
  });

  it("门缺口格specifically 渲染为 entrance 色，而非 buildingFloor 色", () => {
    const bp = buildTinyBp();
    const buf = renderSemanticControlBuffer(bp as any);
    const entrance = SEMANTIC_CONTROL_LEGEND.entrance;
    const buildingFloor = SEMANTIC_CONTROL_LEGEND.buildingFloor;

    for (const [x, y] of bp.doorWorldCells) {
      const i = (y * bp.gridW + x) * 4;
      expect([buf[i], buf[i + 1], buf[i + 2]]).toEqual(entrance);
    }

    // 建筑内其余 FLOOR（非门缺口）格应为 buildingFloor 色 —— 取 item 内部一个非门格核实。
    const nonDoorFloorX = 11, nonDoorFloorY = 5; // 内部一格，非门缺口
    const i2 = (nonDoorFloorY * bp.gridW + nonDoorFloorX) * 4;
    expect([buf[i2], buf[i2 + 1], buf[i2 + 2]]).toEqual(buildingFloor);
  });

  it("道路/水/墙/林各占据的格确实映射到对应图例色", () => {
    const bp = buildTinyBp();
    const buf = renderSemanticControlBuffer(bp as any);
    const at = (x: number, y: number) => {
      const i = (y * bp.gridW + x) * 4;
      return [buf[i], buf[i + 1], buf[i + 2]];
    };
    expect(at(8, 0)).toEqual(SEMANTIC_CONTROL_LEGEND.road);
    expect(at(0, 0)).toEqual(SEMANTIC_CONTROL_LEGEND.water);
    expect(at(0, 12)).toEqual(SEMANTIC_CONTROL_LEGEND.ground); // 树林并入统一的 ground 绿幕
    expect(at(10, 4)).toEqual(SEMANTIC_CONTROL_LEGEND.buildingWall); // item 左上角是墙边框
  });

  it("确定性：同一 bp 渲染两次 → 逐字节一致", () => {
    const bp = buildTinyBp();
    const a = renderSemanticControlBuffer(bp as any);
    const b = renderSemanticControlBuffer(bp as any);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });
});

describe("grid-semantic-control：renderSemanticControlPng（sharp-DI，注入 fake sharp）", () => {
  it("调用 fake sharp 编码为 PNG，且用 raw RGBA 输入声明正确的宽高/通道", async () => {
    const bp = buildTinyBp();
    const calls: any[] = [];
    const fakeSharp = (input: any, opts?: any) => {
      calls.push({ input, opts });
      return {
        png() {
          return this;
        },
        async toBuffer() {
          return Buffer.from("fake-png-bytes");
        },
      };
    };
    const out = await renderSemanticControlPng(bp as any, { deps: { sharp: fakeSharp } });
    expect(Buffer.isBuffer(out)).toBe(true);
    expect(out.toString()).toBe("fake-png-bytes");
    expect(calls).toHaveLength(1);
    expect(calls[0].opts.raw).toEqual({ width: bp.gridW, height: bp.gridH, channels: 4 });
  });
});
