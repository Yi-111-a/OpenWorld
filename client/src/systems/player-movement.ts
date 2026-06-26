// client/src/systems/player-movement.ts
// WX-MOVE-REQ-002 — 被控角色移动的纯逻辑（不依赖 Phaser，便于离线单测）。
// WASD 实时位移 + 墙体滑动 + 边界/碰撞钳制；点击寻路的目标可走性判定。
//
// 仅依赖一个最小地图查询接口（MapManager 满足之），因此可在 vitest 用假对象覆盖
// 「撞墙不进入阻挡格 / 越界被钳制 / 正常推进」等行为。

export type FacingDirection = "up" | "down" | "left" | "right";

export interface WalkQueryMap {
  isWalkable(gx: number, gy: number): boolean;
  pixelToGrid(px: number, py: number): { gx: number; gy: number };
  gridWidth: number;
  gridHeight: number;
  tileSize: number;
}

export interface MoveKeys {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
}

export interface Vec2 {
  x: number;
  y: number;
}

export interface WasdStepResult extends Vec2 {
  moved: boolean;
  direction: FacingDirection | null;
}

/** 像素是否可走：在地图边界内且所在网格可走。 */
export function isPixelWalkable(map: WalkQueryMap, x: number, y: number): boolean {
  const maxX = map.gridWidth * map.tileSize;
  const maxY = map.gridHeight * map.tileSize;
  if (x < 0 || y < 0 || x >= maxX || y >= maxY) return false;
  const { gx, gy } = map.pixelToGrid(x, y);
  return map.isWalkable(gx, gy);
}

function facingOf(dx: number, dy: number): FacingDirection | null {
  if (dx === 0 && dy === 0) return null;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "right" : "left";
  return dy >= 0 ? "down" : "up";
}

/**
 * 根据当前按键与时间增量计算下一帧位置。
 * - 速度有上限（speedPxPerSec），对角线归一化。
 * - 目标格不可走/越界时尝试沿 X 或 Y 单轴滑动（贴墙滑行），仍不行则原地不动。
 * 返回整数像素坐标，保证每个落点 isPixelWalkable 为真（除非完全无法移动）。
 */
export function computeWasdStep(
  map: WalkQueryMap,
  current: Vec2,
  keys: MoveKeys,
  deltaMs: number,
  speedPxPerSec: number,
): WasdStepResult {
  const dx = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
  const dy = (keys.down ? 1 : 0) - (keys.up ? 1 : 0);
  if (dx === 0 && dy === 0) {
    return { x: current.x, y: current.y, moved: false, direction: null };
  }

  const len = Math.hypot(dx, dy) || 1;
  const step = (speedPxPerSec * Math.max(0, deltaMs)) / 1000;
  const vx = (dx / len) * step;
  const vy = (dy / len) * step;

  const can = (nx: number, ny: number) =>
    isPixelWalkable(map, Math.round(nx), Math.round(ny));

  // 1) 完整位移
  if (can(current.x + vx, current.y + vy)) {
    return {
      x: Math.round(current.x + vx),
      y: Math.round(current.y + vy),
      moved: true,
      direction: facingOf(dx, dy),
    };
  }
  // 2) 仅 X 轴滑动
  if (vx !== 0 && can(current.x + vx, current.y)) {
    return {
      x: Math.round(current.x + vx),
      y: current.y,
      moved: true,
      direction: facingOf(dx, 0),
    };
  }
  // 3) 仅 Y 轴滑动
  if (vy !== 0 && can(current.x, current.y + vy)) {
    return {
      x: current.x,
      y: Math.round(current.y + vy),
      moved: true,
      direction: facingOf(0, dy),
    };
  }
  // 4) 被完全挡住：原地不动（朝向仍更新）
  return { x: current.x, y: current.y, moved: false, direction: facingOf(dx, dy) };
}
