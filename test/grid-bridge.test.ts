import { describe, it, expect } from "vitest";
// WX-GEN-REQ-018 — 桥梁一等结构对象 + 桥/路/水结构不变量。
// 守护：① 无桥不得跨水（road 不得贴 water）；② 桥必跨水；③ 桥两端接岸；④ 桥物化确定性；
//        ⑤ 桥 mask / path skeleton 分层像素语义正确。纯逻辑（无 sharp/IO/网络）。
import { buildGlobalWorldBlueprint } from "../generators/map/src/grid-global-blueprint.mjs";
import { detectBridges, validateBridges } from "../generators/map/src/grid-bridges.mjs";
import {
  renderBridgeMaskBuffer,
  renderPathNetworkBuffer,
  renderSemanticControlBuffer,
  classifyGridToKeys,
  SEMANTIC_CONTROL_LEGEND,
} from "../generators/map/src/grid-semantic-control.mjs";
import { T } from "../generators/map/src/grid-content.mjs";

// —— 小工具：手搓网格 ——
function freshGrid(w: number, h: number, fill = T.GRASS): number[][] {
  return Array.from({ length: h }, () => new Array(w).fill(fill));
}

// 一条水平路(y=ROW)跨越一条竖直水带(x∈[wx0,wx1])：交叉处是桥，其余是路；水带其余格是水。
function crossingGrid(size = 16, row = 8, wx0 = 6, wx1 = 8) {
  const g = freshGrid(size, size);
  for (let y = 0; y < size; y++) for (let x = wx0; x <= wx1; x++) g[y][x] = T.WATER; // 竖直水带
  for (let x = 0; x < size; x++) g[row][x] = x >= wx0 && x <= wx1 ? T.BRIDGE : T.ROAD; // 路，过水成桥
  return g;
}

describe("grid-bridges：detectBridges 把连续桥面格物化为结构对象", () => {
  it("水平路跨竖直河 → 恰 1 座桥，dir=H、跨水、两端接岸、valid", () => {
    const g = crossingGrid(16, 8, 6, 8);
    const bridges = detectBridges(g, { blk: 16 });
    expect(bridges).toHaveLength(1);
    const b = bridges[0];
    expect(b.type).toBe("bridge");
    expect(b.dir).toBe("H");
    expect(b.length).toBe(3); // x=6..8
    expect(b.crossesWater).toBe(true);
    expect(b.endsConnected).toBe(2);
    expect(b.valid).toBe(true);
    expect(b.center).toEqual({ x: 7, y: 8 });
  });

  it("竖直路跨水平河 → dir=V", () => {
    const g = freshGrid(16, 16);
    for (let x = 0; x < 16; x++) for (let y = 6; y <= 8; y++) g[y][x] = T.WATER; // 水平水带
    for (let y = 0; y < 16; y++) g[y][8] = y >= 6 && y <= 8 ? T.BRIDGE : T.ROAD; // 竖直路过水成桥
    const bridges = detectBridges(g, { blk: 16 });
    expect(bridges).toHaveLength(1);
    expect(bridges[0].dir).toBe("V");
    expect(bridges[0].length).toBe(3);
    expect(bridges[0].valid).toBe(true);
  });

  it("斜向阶梯桥（对角相邻）被 8 连通合并为一座桥，而非拆成碎桥", () => {
    const g = freshGrid(16, 16);
    // 一条斜向水带 + 斜向桥（阶梯状对角相邻的 BRIDGE 格）。
    const bridgeCells: Array<[number, number]> = [[6, 6], [7, 7], [8, 8]];
    // 水带在桥两侧（让桥确实跨水且两端接路）。
    for (const [x, y] of [[6, 5], [7, 6], [8, 7], [7, 8], [8, 9]] as Array<[number, number]>) g[y][x] = T.WATER;
    for (const [x, y] of bridgeCells) g[y][x] = T.BRIDGE;
    g[5][5] = T.ROAD; // 低端引道
    g[9][9] = T.ROAD; // 高端引道
    const bridges = detectBridges(g, { blk: 16 });
    expect(bridges).toHaveLength(1); // 对角三格合并成一座
    expect(bridges[0].cellCount).toBe(3);
  });

  it("无交叉（路不碰水）→ 0 座桥、0 违例", () => {
    const g = freshGrid(16, 16);
    for (let x = 0; x < 16; x++) g[2][x] = T.ROAD;   // 路在顶部
    for (let y = 10; y < 16; y++) for (let x = 0; x < 4; x++) g[y][x] = T.WATER; // 水在别处
    const bridges = detectBridges(g, { blk: 16 });
    expect(bridges).toHaveLength(0);
    expect(validateBridges(g, bridges)).toHaveLength(0);
  });

  it("确定性：同一网格检测两次 → 桥对象 JSON 逐字节一致", () => {
    const g = crossingGrid();
    const a = detectBridges(g, { blk: 16 });
    const b = detectBridges(g, { blk: 16 });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

describe("grid-bridges：validateBridges 结构不变量", () => {
  it("R1 —— 路直接贴水（无桥跨水）被判为违例", () => {
    const g = freshGrid(16, 16);
    for (let y = 0; y < 16; y++) for (let x = 6; x <= 8; x++) g[y][x] = T.WATER;
    for (let x = 0; x < 16; x++) g[8][x] = T.ROAD; // 路直接铺过水面（x=6..8 处 road 压水）——违规
    const bridges = detectBridges(g, { blk: 16 });
    const v = validateBridges(g, bridges);
    expect(v.some((x) => x.rule === "R1-no-road-crosses-water")).toBe(true);
  });

  it("合法跨水桥 → validateBridges 无违例", () => {
    const g = crossingGrid();
    const bridges = detectBridges(g, { blk: 16 });
    expect(validateBridges(g, bridges)).toHaveLength(0);
  });
});

describe("grid-bridges：真实全局 Blueprint 集成（seed 271828）", () => {
  const DESIGN = { worldName: "宋代河岸城镇", originalPrompt: "宋代河岸城镇：商业街沿河弯曲，中心市场近河湾", paletteHint: "宋代工笔", seed: 271828 };
  const OPT = { n: 3, blk: 64, seed: 271828 };
  const bp = buildGlobalWorldBlueprint(DESIGN, OPT);

  it("blueprint 输出携带 bridges 结构数组", () => {
    expect(Array.isArray(bp.bridges)).toBe(true);
  });

  it("每座检测到的桥都跨水且两端接岸（valid）", () => {
    for (const b of bp.bridges) {
      expect(b.crossesWater, `${b.id} 应跨水`).toBe(true);
      expect(b.endsConnected, `${b.id} 两端应接岸`).toBe(2);
    }
  });

  it("整图无「路直接贴水」违例（跨水处必为桥）", () => {
    const v = validateBridges(bp.grid, bp.bridges);
    expect(v, JSON.stringify(v)).toHaveLength(0);
  });

  it("bridges 随 design+seed 确定性复现", () => {
    const a = buildGlobalWorldBlueprint(DESIGN, OPT);
    const b = buildGlobalWorldBlueprint(DESIGN, OPT);
    expect(JSON.stringify(a.bridges)).toBe(JSON.stringify(b.bridges));
  });
});

describe("grid-semantic-control：桥 mask / path skeleton 分层像素语义", () => {
  // 20×20：竖直水带 x=6..8；水平路 y=10、过水成桥。取远离桥的水格避开桥膨胀影响。
  function layeredGrid() {
    const size = 20, row = 10;
    const bp = { grid: freshGrid(size, size), gridW: size, gridH: size, tiles: [[{ row: 0, col: 0, items: [] }]] };
    for (let y = 0; y < size; y++) for (let x = 6; x <= 8; x++) bp.grid[y][x] = T.WATER;
    for (let x = 0; x < size; x++) bp.grid[row][x] = x >= 6 && x <= 8 ? T.BRIDGE : T.ROAD;
    return bp;
  }
  const px = (buf: Buffer, x: number, y: number, w: number) => {
    const i = (y * w + x) * 4;
    return [buf[i], buf[i + 1], buf[i + 2]];
  };

  it("桥 mask：桥格=白、远处水格=蓝、草地=黑", () => {
    const bp = layeredGrid();
    const buf = renderBridgeMaskBuffer(bp);
    expect(px(buf, 7, 10, 20)).toEqual([255, 255, 255]); // 桥
    expect(px(buf, 7, 0, 20)).toEqual([0, 80, 255]);     // 远处水（y=0，距桥 y=10 超过膨胀半径）
    expect(px(buf, 0, 0, 20)).toEqual([0, 0, 0]);        // 草地
  });

  it("path skeleton：路与桥同为通路色（黄）、水=蓝、草地=黑", () => {
    const bp = layeredGrid();
    const buf = renderPathNetworkBuffer(bp);
    expect(px(buf, 0, 10, 20)).toEqual([255, 255, 0]);  // 路
    expect(px(buf, 7, 10, 20)).toEqual([255, 255, 0]);  // 桥（与路同为通路色，体现 road→桥→road 连续）
    expect(px(buf, 7, 0, 20)).toEqual([0, 80, 255]);    // 远处水
    expect(px(buf, 0, 0, 20)).toEqual([0, 0, 0]);       // 草地
  });

  it("三层共享 classifyGridToKeys → 桥形状逐格一致（base 图桥色 == mask 桥白 的同位置）", () => {
    const bp = layeredGrid();
    const { keys } = classifyGridToKeys(bp);
    const base = renderSemanticControlBuffer(bp);
    const mask = renderBridgeMaskBuffer(bp);
    for (let y = 0; y < 20; y++) {
      for (let x = 0; x < 20; x++) {
        if (keys[y][x] !== "bridge") continue;
        expect(px(base, x, y, 20)).toEqual(SEMANTIC_CONTROL_LEGEND.bridge); // base 图该格是桥色
        expect(px(mask, x, y, 20)).toEqual([255, 255, 255]);                // mask 该格是白
      }
    }
  });
});
