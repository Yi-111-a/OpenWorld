// client/src/systems/player-movement.ts
// WX-MOVE-REQ-002 — 被控角色移动的纯逻辑层（零 Phaser 依赖，vitest 离线单测）。
//
// 本文件是移动行为的唯一真值。设计目标（按实战踩过的失败模式逆推）：
//   1. 绝不死锁：精灵可能被外部系统（寻路急停/对话摆位/接管冻结）留在"阻挡格"像素上。
//      当前位置不可走时进入**逃逸模式**——仅要求不出地图边界即可移动；一旦回到可走格，
//      立即恢复正常碰撞（逐微步重判，帧中途出墙也即时恢复）。
//   2. 抗帧尖峰：单帧 delta 可能尖峰到几百 ms（React 面板挂载/GC）。位移按 ≤1px 的
//      微步逐段推进并逐段做碰撞，大 delta 时平滑走到墙边停下——不原地作废、不穿墙
//      （微步 ≤1px < tileSize，物理上不可能跨过任何格子）。
//   3. 贴墙滑行：斜向输入撞墙时退化为沿可走轴单轴滑动。
//   4. 出界钳制：任何模式（含逃逸）下都不接受出界落点。
//
// 依赖仅一个最小地图查询接口（MapManager 天然满足），测试用假对象覆盖全部行为。

export type FacingDirection = "up" | "down" | "left" | "right";
export type Dir = FacingDirection;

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

// ---------------------------------------------------------------------------
// 双击方向键加速跑（sprint）— WX-MOVE-REQ-002 + 体力门控 WX-NEED-REQ-003。
// 事件驱动：按真实 keydown 喂入 noteDirectionPress（不逐帧轮询，不漏两次按下间的抬起）。
// ---------------------------------------------------------------------------

/** 加速跑速度倍率（相对正常行走速度）。 */
export const SPRINT_SPEED_MULTIPLIER = 2;
/** 双击判定窗口（毫秒）：同方向两次按下间隔 ≤ 此值视为双击。 */
export const DEFAULT_DOUBLE_TAP_WINDOW_MS = 300;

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
 * 记录某方向的一次**真实按下**（调用方须过滤系统自动重复）。
 * 与同方向上次按下间隔 ≤ 窗口 → 进入加速。纯函数，返回新 state。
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

/** 松开全部方向键 → 退出加速（保留各方向按下时刻，供下次双击判定）。 */
export function releaseSprint(state: SprintState): SprintState {
  if (!state.sprinting) return state;
  return { sprinting: false, lastDownAt: { ...state.lastDownAt } };
}

/**
 * 体力软惩罚（WX-NEED-REQ-003）：体力 ≤ 0 → 强制退出加速跑。
 * 体力 > 0 时**原样返回同一引用**（needs-rules.test 依赖此语义）。
 */
export function gateSprintByStamina(state: SprintState, stamina: number): SprintState {
  if (stamina > 0) return state;
  return state.sprinting ? { sprinting: false, lastDownAt: { ...state.lastDownAt } } : state;
}

// ---------------------------------------------------------------------------
// 碰撞查询与吸附
// ---------------------------------------------------------------------------

/** 像素是否可走：在地图边界内且所在网格可走。 */
export function isPixelWalkable(map: WalkQueryMap, x: number, y: number): boolean {
  const maxX = map.gridWidth * map.tileSize;
  const maxY = map.gridHeight * map.tileSize;
  if (x < 0 || y < 0 || x >= maxX || y >= maxY) return false;
  const { gx, gy } = map.pixelToGrid(x, y);
  return map.isWalkable(gx, gy);
}

/**
 * BFS 找最近可走格并返回其中心像素；(x,y) 已可走则原样（取整）返回；
 * maxRadiusTiles 内找不到返回 null。
 * 用途（WX-MOVE-REQ-002 防"附身即卡死"）：接管会把精灵冻结在寻路切角/摆位的瞬时位置，
 * 可能落在阻挡格 → takeControl 时先吸附到最近可走格；computeWasdStep 的逃逸模式为二道保险。
 */
export function snapToNearestWalkable(
  map: WalkQueryMap,
  x: number,
  y: number,
  maxRadiusTiles = 12,
): Vec2 | null {
  const rx = Math.round(x);
  const ry = Math.round(y);
  if (isPixelWalkable(map, rx, ry)) return { x: rx, y: ry };

  // 起点格：先把像素钳进地图，再转网格（出界像素也能得到合法 BFS 起点）。
  const start = map.pixelToGrid(
    Math.max(0, Math.min(map.gridWidth * map.tileSize - 1, rx)),
    Math.max(0, Math.min(map.gridHeight * map.tileSize - 1, ry)),
  );
  const half = Math.floor(map.tileSize / 2);
  const seen = new Set<number>([start.gy * map.gridWidth + start.gx]);
  const queue: Array<{ gx: number; gy: number; d: number }> = [{ ...start, d: 0 }];
  let head = 0;
  while (head < queue.length) {
    const { gx, gy, d } = queue[head++];
    if (d > maxRadiusTiles) continue;
    if (map.isWalkable(gx, gy)) {
      return { x: gx * map.tileSize + half, y: gy * map.tileSize + half };
    }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = gx + dx;
      const ny = gy + dy;
      if (nx < 0 || ny < 0 || nx >= map.gridWidth || ny >= map.gridHeight) continue;
      const key = ny * map.gridWidth + nx;
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push({ gx: nx, gy: ny, d: d + 1 });
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// WASD 逐帧推进（微步碰撞积分）
// ---------------------------------------------------------------------------

function facingOf(dx: number, dy: number): FacingDirection | null {
  if (dx === 0 && dy === 0) return null;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "right" : "left";
  return dy >= 0 ? "down" : "up";
}

/** 微步长度（px）。≤1px < tileSize ⇒ 任何单个微步都不可能跨过一整格（不穿墙的根基）。 */
const MICRO_STEP_PX = 1;
/** 单帧微步数上限（防御异常 delta；1e4 px 已远超任何真实帧位移）。 */
const MAX_MICRO_STEPS = 10_000;

/**
 * 根据当前按键与时间增量计算本帧落点（WX-MOVE-REQ-002 核心）。
 *
 * 算法：总位移 = speed×delta（对角线归一化），拆成 ≤1px 微步逐段推进；每个微步：
 *   a. 判定当前像素是否可走 → 决定本微步用正常碰撞还是逃逸模式（仅限界内）；
 *   b. 先试全向量，撞墙则依次试 X 轴滑动、Y 轴滑动（贴墙滑行）；
 *   c. 三者皆不可 → 本帧剩余位移作废（已平滑走到墙边）。
 *
 * 返回整数像素坐标。正常模式下落点必可走；逃逸模式下落点必在界内。
 */
export function computeWasdStep(
  map: WalkQueryMap,
  current: Vec2,
  keys: MoveKeys,
  deltaMs: number,
  speedPxPerSec: number,
): WasdStepResult {
  const startX = Math.round(current.x);
  const startY = Math.round(current.y);

  const inputX = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
  const inputY = (keys.down ? 1 : 0) - (keys.up ? 1 : 0);
  if (inputX === 0 && inputY === 0) {
    return { x: startX, y: startY, moved: false, direction: null };
  }

  const norm = Math.hypot(inputX, inputY);
  const ux = inputX / norm;
  const uy = inputY / norm;
  const totalDist = (speedPxPerSec * Math.max(0, deltaMs)) / 1000;

  // 逃逸模式的边界（浮点判定，杜绝 round(-0.4)→0 之类的边缘漏出）。
  const maxX = map.gridWidth * map.tileSize - 1;
  const maxY = map.gridHeight * map.tileSize - 1;
  const inBounds = (x: number, y: number) => x >= 0 && y >= 0 && x <= maxX && y <= maxY;

  let x = current.x;
  let y = current.y;
  let remaining = Math.min(totalDist, MAX_MICRO_STEPS * MICRO_STEP_PX);

  while (remaining > 1e-9) {
    const step = Math.min(remaining, MICRO_STEP_PX);
    remaining -= step;

    // 每微步重判"当前像素是否可走"：帧中途走出墙体 → 后续微步立即恢复正常碰撞。
    const escaping = !isPixelWalkable(map, Math.round(x), Math.round(y));
    const ok = escaping
      ? (nx: number, ny: number) => inBounds(nx, ny)
      : (nx: number, ny: number) => isPixelWalkable(map, Math.round(nx), Math.round(ny));

    if (ok(x + ux * step, y + uy * step)) {
      // 全向量推进。
      x += ux * step;
      y += uy * step;
    } else if (ux !== 0 && ok(x + ux * step, y)) {
      // 贴墙滑行：仅 X 轴。
      x += ux * step;
    } else if (uy !== 0 && ok(x, y + uy * step)) {
      // 贴墙滑行：仅 Y 轴。
      y += uy * step;
    } else {
      break; // 完全挡住：已推进到贴墙位置，本帧剩余位移作废。
    }
  }

  const endX = Math.round(x);
  const endY = Math.round(y);
  const moved = endX !== startX || endY !== startY;
  // 朝向：动了按实际净位移（滑行时反映滑行轴）；没动按输入意图（面壁转身）。
  const direction = moved ? facingOf(endX - startX, endY - startY) : facingOf(inputX, inputY);
  return { x: endX, y: endY, moved, direction };
}
