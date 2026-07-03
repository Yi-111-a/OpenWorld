import { describe, it, expect } from "vitest";
import {
  computeWasdStep,
  isPixelWalkable,
  snapToNearestWalkable,
  createSprintState,
  noteDirectionPress,
  releaseSprint,
  gateSprintByStamina,
  SPRINT_SPEED_MULTIPLIER,
  DEFAULT_DOUBLE_TAP_WINDOW_MS,
  type WalkQueryMap,
  type MoveKeys,
  type SprintState,
} from "../client/src/systems/player-movement.js";

// WX-MOVE-REQ-002 / WX-MOVE-TEST-002（逻辑层）— 被控角色移动纯逻辑的行为测试：
// 推进/朝向、碰撞、贴墙滑行、出界钳制、阻挡格逃逸、附身吸附、帧尖峰子步进、双击加速跑。
// 浏览器层（真实键盘/点击寻路/接管高亮/截图）由 e2e/free-movement.spec.ts 覆盖（env 门控）。

const TILE = 32;

// 10x10 网格；除 x=5 整列为墙（阻挡）外全部可走。
function makeMap(walls?: (gx: number, gy: number) => boolean): WalkQueryMap {
  const gridWidth = 10;
  const gridHeight = 10;
  const isWall = walls ?? ((gx: number) => gx === 5);
  return {
    gridWidth,
    gridHeight,
    tileSize: TILE,
    pixelToGrid: (px, py) => ({ gx: Math.floor(px / TILE), gy: Math.floor(py / TILE) }),
    isWalkable: (gx, gy) => {
      if (gx < 0 || gy < 0 || gx >= gridWidth || gy >= gridHeight) return false;
      return !isWall(gx, gy);
    },
  };
}

const NO_KEYS: MoveKeys = { up: false, down: false, left: false, right: false };
const SPEED = 120; // px/s

describe("player-movement: isPixelWalkable", () => {
  const map = makeMap();
  it("墙列不可走、空地可走、四向越界均不可走", () => {
    expect(isPixelWalkable(map, 32, 32)).toBe(true);
    expect(isPixelWalkable(map, 5 * TILE + 4, 32)).toBe(false); // gx5 墙
    expect(isPixelWalkable(map, -1, 10)).toBe(false);
    expect(isPixelWalkable(map, 10, -1)).toBe(false);
    expect(isPixelWalkable(map, 10 * TILE, 10)).toBe(false);
    expect(isPixelWalkable(map, 10, 10 * TILE)).toBe(false);
  });
});

describe("player-movement: computeWasdStep 基础推进/朝向", () => {
  const map = makeMap();

  it("无按键不移动、无朝向", () => {
    const r = computeWasdStep(map, { x: 64, y: 64 }, NO_KEYS, 16, SPEED);
    expect(r.moved).toBe(false);
    expect(r.direction).toBeNull();
    expect({ x: r.x, y: r.y }).toEqual({ x: 64, y: 64 });
  });

  it("四个方向各自推进且朝向正确", () => {
    const cases: Array<[Partial<MoveKeys>, "up" | "down" | "left" | "right"]> = [
      [{ right: true }, "right"],
      [{ left: true }, "left"],
      [{ up: true }, "up"],
      [{ down: true }, "down"],
    ];
    for (const [key, dir] of cases) {
      const r = computeWasdStep(map, { x: 96, y: 96 }, { ...NO_KEYS, ...key }, 100, SPEED);
      expect(r.moved).toBe(true);
      expect(r.direction).toBe(dir);
      const d = Math.hypot(r.x - 96, r.y - 96);
      expect(d).toBeGreaterThan(0);
    }
  });

  it("位移量 ≈ speed × delta（开阔地，100ms → 12px）", () => {
    const r = computeWasdStep(map, { x: 64, y: 64 }, { ...NO_KEYS, right: true }, 100, SPEED);
    expect(r.x - 64).toBeGreaterThanOrEqual(11);
    expect(r.x - 64).toBeLessThanOrEqual(13);
    expect(r.y).toBe(64);
  });

  it("对角线归一化：斜向总位移与单向一致（不 √2 倍超速）", () => {
    const r = computeWasdStep(map, { x: 64, y: 64 }, { ...NO_KEYS, right: true, down: true }, 100, SPEED);
    const d = Math.hypot(r.x - 64, r.y - 64);
    expect(d).toBeGreaterThanOrEqual(10);
    expect(d).toBeLessThanOrEqual(14);
  });

  it("多帧累积：按住右键约 600ms（36 帧）x 增加 ≥24px 且每个落点可走", () => {
    let pos = { x: 64, y: 64 };
    for (let i = 0; i < 36; i++) {
      const r = computeWasdStep(map, pos, { ...NO_KEYS, right: true }, 1000 / 60, SPEED);
      expect(isPixelWalkable(map, r.x, r.y)).toBe(true);
      pos = { x: r.x, y: r.y };
    }
    expect(pos.x - 64).toBeGreaterThanOrEqual(24);
  });
});

describe("player-movement: 碰撞/贴墙滑行/出界钳制", () => {
  const map = makeMap();

  it("撞墙不进入阻挡格（大步长也停在墙左侧可走格）", () => {
    const start = { x: 4 * TILE + 30, y: 64 };
    const r = computeWasdStep(map, start, { ...NO_KEYS, right: true }, 1000, SPEED);
    expect(isPixelWalkable(map, r.x, r.y)).toBe(true);
    expect(map.pixelToGrid(r.x, r.y).gx).not.toBe(5);
  });

  it("面壁被完全挡住：moved=false 但朝向仍为输入方向（转身面墙）", () => {
    const r = computeWasdStep(map, { x: 5 * TILE - 1, y: 64 }, { ...NO_KEYS, right: true }, 16, SPEED);
    expect(r.moved).toBe(false);
    expect(r.direction).toBe("right");
    expect({ x: r.x, y: r.y }).toEqual({ x: 5 * TILE - 1, y: 64 });
  });

  it("贴墙滑行：右+下撞墙时 X 被挡、沿 Y 向下滑动", () => {
    const start = { x: 4 * TILE + 30, y: 64 };
    const r = computeWasdStep(map, start, { ...NO_KEYS, right: true, down: true }, 1000, SPEED);
    expect(isPixelWalkable(map, r.x, r.y)).toBe(true);
    expect(map.pixelToGrid(r.x, r.y).gx).not.toBe(5);
    expect(r.y).toBeGreaterThan(start.y);
  });

  it("出界钳制：最左侧继续向左不出界，最下侧向下不出界", () => {
    const l = computeWasdStep(map, { x: 2, y: 64 }, { ...NO_KEYS, left: true }, 1000, SPEED);
    expect(l.x).toBeGreaterThanOrEqual(0);
    expect(isPixelWalkable(map, l.x, l.y)).toBe(true);

    const b = computeWasdStep(map, { x: 64, y: 10 * TILE - 2 }, { ...NO_KEYS, down: true }, 1000, SPEED);
    expect(b.y).toBeLessThanOrEqual(10 * TILE - 1);
    expect(isPixelWalkable(map, b.x, b.y)).toBe(true);
  });
});

// 帧尖峰（React 面板挂载/GC 可把单帧 delta 顶到几百 ms）：位移必须按 ≤tile/2 子步推进，
// 大步长在墙前应平滑走到贴墙处停下（不原地作废），开阔地不失真，且永不穿墙。
describe("player-movement: 大 delta 子步进（抗帧尖峰）", () => {
  const map = makeMap();

  it("delta=500ms 在墙前：推进到贴墙（墙左边缘 1px 内）而非原地不动", () => {
    // 起点距墙 60px（墙 gx5 从 x=160 起），500ms × 120px/s = 60px 恰好顶到墙。
    const start = { x: 100, y: 64 };
    const r = computeWasdStep(map, start, { ...NO_KEYS, right: true }, 500, SPEED);
    expect(r.moved).toBe(true);
    expect(r.x).toBeGreaterThanOrEqual(5 * TILE - 2); // 贴到墙边（158+）
    expect(isPixelWalkable(map, r.x, r.y)).toBe(true); // 但没进墙
  });

  it("开阔地 delta=500ms：位移 ≈ speed×delta（不因子步进损失距离）", () => {
    const r = computeWasdStep(map, { x: 32, y: 288 }, { ...NO_KEYS, right: true }, 500, SPEED);
    expect(r.x - 32).toBeGreaterThanOrEqual(58);
    expect(r.x - 32).toBeLessThanOrEqual(62);
  });

  it("不得穿越 1 格厚的墙：无论 delta 多大都停在墙前", () => {
    for (const delta of [100, 250, 500, 1000, 5000]) {
      const r = computeWasdStep(map, { x: 64, y: 64 }, { ...NO_KEYS, right: true }, delta, SPEED);
      // gx5 一列墙厚 32px；若步长未子步进，大 delta 会直接跨到 gx6+。
      expect(map.pixelToGrid(r.x, r.y).gx).toBeLessThanOrEqual(4);
      expect(isPixelWalkable(map, r.x, r.y)).toBe(true);
    }
  });
});

// 防"附身即卡死"（实战诊断实锤 anomaly=blocked）：接管/急停会把精灵冻结在寻路切角/
// 对话摆位的瞬时位置，可能落在阻挡格内。当前格不可走 → 逃逸模式（仅要求界内）放行。
describe("player-movement: 阻挡格逃逸（当前位置不可走仍能移动）", () => {
  const map = makeMap();

  it("当前位置在墙格内，按右仍能移动（不死锁）", () => {
    const r = computeWasdStep(map, { x: 5 * TILE + 16, y: 64 }, { ...NO_KEYS, right: true }, 100, SPEED);
    expect(r.moved).toBe(true);
    expect(r.x).toBeGreaterThan(5 * TILE + 16);
  });

  it("持续向右可走出墙；出墙后恢复正常碰撞（不能再退回墙内）", () => {
    let pos = { x: 5 * TILE + 16, y: 64 };
    for (let i = 0; i < 20 && !isPixelWalkable(map, pos.x, pos.y); i++) {
      const r = computeWasdStep(map, pos, { ...NO_KEYS, right: true }, 100, SPEED);
      pos = { x: r.x, y: r.y };
    }
    expect(isPixelWalkable(map, pos.x, pos.y)).toBe(true); // 已逃出墙

    // 从墙右侧的可走格再向左：正常碰撞生效，不得回到墙格。
    const back = computeWasdStep(map, { x: 6 * TILE + 2, y: 64 }, { ...NO_KEYS, left: true }, 100, SPEED);
    expect(isPixelWalkable(map, back.x, back.y)).toBe(true);
    expect(map.pixelToGrid(back.x, back.y).gx).toBe(6);
  });

  it("大 delta 帧中途出墙也即时恢复碰撞：不会借逃逸惯性穿越下一堵墙", () => {
    // gx5 与 gx7 两列墙，起点在 gx5 墙内；一帧 1000ms=120px 足够横跨 gx6 撞上 gx7。
    const twoWalls = makeMap((gx) => gx === 5 || gx === 7);
    const r = computeWasdStep(twoWalls, { x: 5 * TILE + 16, y: 64 }, { ...NO_KEYS, right: true }, 1000, SPEED);
    expect(map.pixelToGrid(r.x, r.y).gx).toBe(6); // 停在两墙之间的可走列
    expect(isPixelWalkable(twoWalls, r.x, r.y)).toBe(true);
  });

  it("逃逸时仍不可出界（全图阻挡向左上角逃逸）", () => {
    const wallMap = makeMap(() => true);
    const r = computeWasdStep(wallMap, { x: 2, y: 2 }, { ...NO_KEYS, left: true, up: true }, 100, SPEED);
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.y).toBeGreaterThanOrEqual(0);
  });
});

describe("player-movement: snapToNearestWalkable（附身落点吸附）", () => {
  it("阻挡格 → 吸附到最近可走格中心", () => {
    const map = makeMap();
    const p = snapToNearestWalkable(map, 5 * TILE + 16, 64);
    expect(p).not.toBeNull();
    expect(isPixelWalkable(map, p!.x, p!.y)).toBe(true);
    expect([4 * TILE + TILE / 2, 6 * TILE + TILE / 2]).toContain(p!.x);
  });

  it("已在可走格 → 原样（取整）返回", () => {
    const map = makeMap();
    expect(snapToNearestWalkable(map, 64, 64)).toEqual({ x: 64, y: 64 });
    expect(snapToNearestWalkable(map, 64.4, 63.6)).toEqual({ x: 64, y: 64 });
  });

  it("半径内无可走 → 返回 null", () => {
    const wallMap = makeMap(() => true);
    expect(snapToNearestWalkable(wallMap, 64, 64, 3)).toBeNull();
  });
});

// WX-MOVE-REQ-002（加速跑）+ WX-NEED-REQ-003（体力门控）。
describe("player-movement: 双击加速跑（事件驱动）", () => {
  const W = DEFAULT_DOUBLE_TAP_WINDOW_MS;

  it("单次按下不加速", () => {
    let s: SprintState = createSprintState();
    s = noteDirectionPress(s, "right", 0, W);
    expect(s.sprinting).toBe(false);
  });

  it("窗口内同方向二次按下进入加速", () => {
    let s: SprintState = createSprintState();
    s = noteDirectionPress(s, "right", 0, W);
    s = noteDirectionPress(s, "right", 150, W);
    expect(s.sprinting).toBe(true);
  });

  it("两次按下间隔超过窗口不加速", () => {
    let s: SprintState = createSprintState();
    s = noteDirectionPress(s, "right", 0, W);
    s = noteDirectionPress(s, "right", W + 50, W);
    expect(s.sprinting).toBe(false);
  });

  it("不同方向各按一次不构成双击", () => {
    let s: SprintState = createSprintState();
    s = noteDirectionPress(s, "right", 0, W);
    s = noteDirectionPress(s, "down", 100, W);
    expect(s.sprinting).toBe(false);
  });

  it("加速中松开全部方向键即退出；未加速时 releaseSprint 返回同引用", () => {
    let s: SprintState = createSprintState();
    expect(releaseSprint(s)).toBe(s);
    s = noteDirectionPress(s, "right", 0, W);
    s = noteDirectionPress(s, "right", 150, W);
    expect(s.sprinting).toBe(true);
    s = releaseSprint(s);
    expect(s.sprinting).toBe(false);
  });

  it("退出加速后仍可再次双击进入", () => {
    let s: SprintState = createSprintState();
    s = noteDirectionPress(s, "up", 0, W);
    s = noteDirectionPress(s, "up", 100, W);
    s = releaseSprint(s);
    s = noteDirectionPress(s, "up", 200, W); // 距上次按下 100ms，窗口内 → 再次进入
    expect(s.sprinting).toBe(true);
  });

  it("体力≤0 → gateSprintByStamina 强制退出；体力>0 原样返回同引用", () => {
    const on: SprintState = { ...createSprintState(), sprinting: true };
    expect(gateSprintByStamina(on, 0).sprinting).toBe(false);
    expect(gateSprintByStamina(on, -5).sprinting).toBe(false);
    expect(gateSprintByStamina(on, 1)).toBe(on);
    const off = createSprintState();
    expect(gateSprintByStamina(off, 0)).toBe(off); // 本就未加速 → 同引用
  });

  it("加速速度恰为正常速度的 2×（单帧位移之比）", () => {
    const map = makeMap();
    const start = { x: 32, y: 64 };
    const base = 100;
    const dt = 200;
    const normal = computeWasdStep(map, start, { ...NO_KEYS, right: true }, dt, base);
    const sprint = computeWasdStep(
      map,
      start,
      { ...NO_KEYS, right: true },
      dt,
      base * SPRINT_SPEED_MULTIPLIER,
    );
    const dn = normal.x - start.x; // 100×0.2 = 20
    const ds = sprint.x - start.x; // 200×0.2 = 40
    expect(SPRINT_SPEED_MULTIPLIER).toBe(2);
    expect(ds / dn).toBeGreaterThan(1.9);
    expect(ds / dn).toBeLessThan(2.1);
  });
});
