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

// —— 双击方向键加速跑（sprint）——
// 纯逻辑：检测「同一方向在窗口内二次按下（双击）」→ 进入加速；松开全部方向键退出。
// 采用**事件驱动**（按真实 keydown 事件喂入 noteDirectionPress），不依赖逐帧轮询，
// 因此不会漏掉两次按下之间短暂的抬起。与 Phaser 解耦，便于离线单测。

/** 加速跑速度倍率（相对正常行走速度）。 */
export const SPRINT_SPEED_MULTIPLIER = 2;
/** 双击判定窗口（毫秒）：两次按下间隔不超过此值视为双击。 */
export const DEFAULT_DOUBLE_TAP_WINDOW_MS = 300;

export type Dir = "up" | "down" | "left" | "right";

export interface SprintState {
  sprinting: boolean;
  lastDownAt: Record<Dir, number>;
}

export function createSprintState(): SprintState {
  return {
    sprinting: false,
    lastDownAt: { up: -Infinity, down: -Infinity, left: -Infinity, right: -Infinity },
  };
}

/**
 * 记录某方向的一次**真实按下**（非自动重复）。
 * 若距同方向上次按下 ≤ 窗口 → 进入加速（双击触发）。返回新的 state（不改入参）。
 */
export function noteDirectionPress(
  state: SprintState,
  dir: Dir,
  now: number,
  doubleTapWindowMs: number = DEFAULT_DOUBLE_TAP_WINDOW_MS,
): SprintState {
  const lastDownAt = { ...state.lastDownAt };
  const sprinting = state.sprinting || now - lastDownAt[dir] <= doubleTapWindowMs;
  lastDownAt[dir] = now;
  return { sprinting, lastDownAt };
}

/** 松开全部方向键时退出加速（保留各方向上次按下时刻，供下次双击判定）。 */
export function releaseSprint(state: SprintState): SprintState {
  if (!state.sprinting) return state;
  return { sprinting: false, lastDownAt: { ...state.lastDownAt } };
}

/**
 * 体力软惩罚（Phase 4 / WX-NEED-REQ-003）：体力 ≤ 0 → 强制退出/禁止加速跑。
 * 体力 > 0 时原样返回；≤ 0 时清掉 sprinting（保留按下时刻，恢复体力后可再次双击）。
 */
export function gateSprintByStamina(state: SprintState, stamina: number): SprintState {
  if (stamina > 0) return state;
  return state.sprinting ? { sprinting: false, lastDownAt: { ...state.lastDownAt } } : state;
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
