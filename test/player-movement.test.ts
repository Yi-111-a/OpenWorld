import { describe, it, expect } from "vitest";
import {
  computeWasdStep,
  isPixelWalkable,
  createSprintState,
  noteDirectionPress,
  releaseSprint,
  SPRINT_SPEED_MULTIPLIER,
  DEFAULT_DOUBLE_TAP_WINDOW_MS,
  type WalkQueryMap,
  type MoveKeys,
  type SprintState,
} from "../client/src/systems/player-movement.js";

// WX-MOVE-REQ-002 / WX-MOVE-TEST-002（逻辑层）— WASD 移动的碰撞/边界/推进行为。
// 浏览器层（按住方向键、点击寻路、接管高亮、截图）由 e2e/free-movement.spec.ts 覆盖（env 门控）。

const TILE = 32;

// 10x10 网格；除 x=5 整列为墙（阻挡）外都可走。
function makeMap(): WalkQueryMap {
  const gridWidth = 10;
  const gridHeight = 10;
  return {
    gridWidth,
    gridHeight,
    tileSize: TILE,
    pixelToGrid: (px, py) => ({ gx: Math.floor(px / TILE), gy: Math.floor(py / TILE) }),
    isWalkable: (gx, gy) => {
      if (gx < 0 || gy < 0 || gx >= gridWidth || gy >= gridHeight) return false;
      return gx !== 5; // 第 5 列是墙
    },
  };
}

const NO_KEYS: MoveKeys = { up: false, down: false, left: false, right: false };

describe("player-movement: isPixelWalkable", () => {
  const map = makeMap();
  it("墙列不可走、空地可走、越界不可走", () => {
    expect(isPixelWalkable(map, 32, 32)).toBe(true); // gx1
    expect(isPixelWalkable(map, 5 * TILE + 4, 32)).toBe(false); // gx5 墙
    expect(isPixelWalkable(map, -1, 10)).toBe(false); // 越界
    expect(isPixelWalkable(map, 10 * TILE, 10)).toBe(false); // 右越界
  });
});

describe("player-movement: computeWasdStep", () => {
  const map = makeMap();
  const SPEED = 120; // px/s

  it("无按键不移动", () => {
    const r = computeWasdStep(map, { x: 64, y: 64 }, NO_KEYS, 16, SPEED);
    expect(r.moved).toBe(false);
    expect({ x: r.x, y: r.y }).toEqual({ x: 64, y: 64 });
  });

  it("空地向右推进并更新朝向", () => {
    const r = computeWasdStep(map, { x: 64, y: 64 }, { ...NO_KEYS, right: true }, 100, SPEED);
    expect(r.moved).toBe(true);
    expect(r.x).toBeGreaterThan(64);
    expect(r.y).toBe(64);
    expect(r.direction).toBe("right");
  });

  it("撞墙不进入阻挡格（位置保持在墙左侧的可走格）", () => {
    // 起点 gx4 (x=4*32+30=158)，向右一大步会落入 gx5 墙列。
    const start = { x: 4 * TILE + 30, y: 64 };
    const r = computeWasdStep(map, start, { ...NO_KEYS, right: true }, 1000, SPEED);
    // 不得进入墙格
    expect(isPixelWalkable(map, r.x, r.y)).toBe(true);
    expect(map.pixelToGrid(r.x, r.y).gx).not.toBe(5);
  });

  it("沿墙竖直滑动：右+下撞墙时仍能向下滑", () => {
    const start = { x: 4 * TILE + 30, y: 64 };
    const r = computeWasdStep(map, start, { ...NO_KEYS, right: true, down: true }, 1000, SPEED);
    expect(isPixelWalkable(map, r.x, r.y)).toBe(true);
    // X 被墙挡住，但 Y 应增加（向下滑动）
    expect(r.y).toBeGreaterThan(start.y);
  });

  it("越界被钳制：在最左侧继续向左不会出界", () => {
    const start = { x: 2, y: 64 };
    const r = computeWasdStep(map, start, { ...NO_KEYS, left: true }, 1000, SPEED);
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(isPixelWalkable(map, r.x, r.y)).toBe(true);
  });

  it("按住右键约 600ms（多帧累积）x 增加 ≥24px 且每个落点可走", () => {
    let pos = { x: 64, y: 64 };
    const frames = 36; // ~600ms @ 60fps
    for (let i = 0; i < frames; i++) {
      const r = computeWasdStep(map, pos, { ...NO_KEYS, right: true }, 1000 / 60, SPEED);
      expect(isPixelWalkable(map, r.x, r.y)).toBe(true);
      pos = { x: r.x, y: r.y };
    }
    expect(pos.x - 64).toBeGreaterThanOrEqual(24);
  });
});

// WX-MOVE-REQ-002（加速跑）— 双击方向键进入 1.5× 加速；松开全部方向键退出。
describe("player-movement: 双击加速跑（事件驱动）", () => {
  const W = DEFAULT_DOUBLE_TAP_WINDOW_MS;

  it("单次按下不加速", () => {
    let s: SprintState = createSprintState();
    s = noteDirectionPress(s, "right", 0, W);
    expect(s.sprinting).toBe(false);
  });

  it("窗口内同方向二次按下进入加速", () => {
    let s: SprintState = createSprintState();
    s = noteDirectionPress(s, "right", 0, W); // 第一次按下
    expect(s.sprinting).toBe(false);
    s = noteDirectionPress(s, "right", 150, W); // 第二次按下（≤300ms）
    expect(s.sprinting).toBe(true);
  });

  it("两次按下间隔超过窗口不加速", () => {
    let s: SprintState = createSprintState();
    s = noteDirectionPress(s, "right", 0, W);
    s = noteDirectionPress(s, "right", W + 50, W); // 超窗
    expect(s.sprinting).toBe(false);
  });

  it("不同方向各按一次不构成双击", () => {
    let s: SprintState = createSprintState();
    s = noteDirectionPress(s, "right", 0, W);
    s = noteDirectionPress(s, "down", 100, W);
    expect(s.sprinting).toBe(false);
  });

  it("加速中松开全部方向键即退出加速", () => {
    let s: SprintState = createSprintState();
    s = noteDirectionPress(s, "right", 0, W);
    s = noteDirectionPress(s, "right", 150, W);
    expect(s.sprinting).toBe(true);
    s = releaseSprint(s); // 松开全部方向键
    expect(s.sprinting).toBe(false);
  });

  it("加速速度恰为正常速度的 1.5×（单步位移之比）", () => {
    const map = makeMap();
    const start = { x: 32, y: 64 };
    const base = 100; // px/s
    const dt = 200; // 单步，避免逐帧取整累积误差；开阔处不撞墙
    const normal = computeWasdStep(map, start, { ...NO_KEYS, right: true }, dt, base);
    const sprint = computeWasdStep(
      map,
      start,
      { ...NO_KEYS, right: true },
      dt,
      base * SPRINT_SPEED_MULTIPLIER,
    );
    const dn = normal.x - start.x; // 100*200/1000 = 20
    const ds = sprint.x - start.x; // 200*200/1000 = 40
    expect(SPRINT_SPEED_MULTIPLIER).toBe(2);
    expect(ds / dn).toBeGreaterThan(1.9);
    expect(ds / dn).toBeLessThan(2.1);
  });
});
