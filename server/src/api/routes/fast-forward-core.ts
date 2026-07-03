import { Router } from "express";

/**
 * WX-UX-REQ-002 — 「跳到明早」批量推进（引擎零改动）。
 *
 * 本文件是**纯工厂层**：不 import appContext / simulation-engine，
 * 通过依赖注入拿「读当前时间 / 单步 tick / 忙碌守卫」，
 * 便于离线单测注入假引擎断言循环行为（终点、有界性、忙碌拒绝）。
 * 真实接线见同目录 `fast-forward.ts`。
 *
 * 语义：从 {day D, tick T} 循环调用现有 simulateTick() 直到 {day D+1, tick 0}
 * （即"下一游戏日 tick0 = 明早"），硬上限 cycleTicks+1 次防死循环。
 */

export interface FastForwardGameTime {
  day: number;
  tick: number;
}

/** 从当前时间到下一游戏日 tick0 还差多少个 tick（cycleTicks/日）。 */
export function ticksUntilNextMorning(current: FastForwardGameTime, cycleTicks: number): number {
  return Math.max(1, cycleTicks - current.tick);
}

export interface FastForwardDeps {
  getCurrentTime(): FastForwardGameTime;
  getCycleTicks(): number;
  /** 现有单步推进函数（appContext.simulationEngine.simulateTick），返回该 tick 事件。 */
  simulateTick(): Promise<unknown[]>;
  /** 已有 tick 在跑 → 409 拒绝。 */
  isBusy(): boolean;
  busyMessage(): string;
  /** 活动守卫（simulation-activity.beginSimulationTick 同款契约）。 */
  beginTick(): () => void;
  /** 把 GameTime 转成带 timeString/period 的响应体。 */
  buildTimeInfo(time: FastForwardGameTime): unknown;
  /** 每 tick 照常广播（websocket 订阅方不缺帧）；可选。 */
  onTickEvents?(gameTime: FastForwardGameTime, events: unknown[]): void;
  /** 状态广播（running/idle）；可选。 */
  emitStatus?(payload: { status: string }): void;
}

export function createFastForwardRouter(deps: FastForwardDeps): Router {
  const router = Router();

  // POST /skip-to-morning — 批量推进到下一游戏日 tick0
  router.post("/skip-to-morning", async (_req, res) => {
    if (deps.isBusy()) {
      res.status(409).json({ error: deps.busyMessage() });
      return;
    }

    const start = deps.getCurrentTime();
    const targetDay = start.day + 1;
    const maxLoops = deps.getCycleTicks() + 1;
    let ticksAdvanced = 0;
    let eventCount = 0;

    deps.emitStatus?.({ status: "running" });
    try {
      while (ticksAdvanced < maxLoops) {
        const now = deps.getCurrentTime();
        if (now.day > start.day) break; // 已跨日（跨日 tick 后引擎时间为 {D+1, 0}）
        const finishTick = deps.beginTick();
        let events: unknown[];
        try {
          events = await deps.simulateTick();
        } finally {
          finishTick();
        }
        ticksAdvanced += 1;
        eventCount += Array.isArray(events) ? events.length : 0;
        deps.onTickEvents?.(deps.getCurrentTime(), events);
      }

      const end = deps.getCurrentTime();
      const targetReached = end.day === targetDay && end.tick === 0;
      deps.emitStatus?.({ status: "idle" });
      res.json({
        ok: true,
        gameTime: deps.buildTimeInfo(end),
        ticksAdvanced,
        eventCount,
        targetReached,
      });
    } catch (err) {
      deps.emitStatus?.({ status: "idle" });
      res.status(500).json({ error: String(err) });
    }
  });

  return router;
}
