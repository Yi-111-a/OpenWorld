import { describe, it, expect } from "vitest";
import express from "express";
import request from "supertest";
import {
  createFastForwardRouter,
  ticksUntilNextMorning,
  type FastForwardDeps,
  type FastForwardGameTime,
} from "../server/src/api/routes/fast-forward-core.js";

// WX-UX-REQ-002 / WX-UX-TEST-002 —— 「跳到明早」批量推进端点：
// 注入假引擎（引擎零改动的行为验证），断言终点 {day+1, tick0}、tick 数、
// 忙碌 409 零推进、坏引擎有界停止（cycleTicks+1 硬上限）、活动守卫逐 tick 配对。

interface FakeWorldOptions {
  cycleTicks: number;
  start?: FastForwardGameTime;
  busy?: boolean;
  /** 坏引擎：simulateTick 永不推进时间（验证有界性）。 */
  broken?: boolean;
}

function makeFakeWorld(opts: FakeWorldOptions) {
  let time: FastForwardGameTime = { ...(opts.start ?? { day: 1, tick: 0 }) };
  let tickCalls = 0;
  let guardBegun = 0;
  let guardFinished = 0;

  const deps: FastForwardDeps = {
    getCurrentTime: () => ({ ...time }),
    getCycleTicks: () => opts.cycleTicks,
    simulateTick: async () => {
      tickCalls += 1;
      if (!opts.broken) {
        time =
          time.tick >= opts.cycleTicks - 1
            ? { day: time.day + 1, tick: 0 }
            : { day: time.day, tick: time.tick + 1 };
      }
      return [{ id: `evt-${tickCalls}` }, { id: `evt-${tickCalls}-b` }];
    },
    isBusy: () => Boolean(opts.busy),
    busyMessage: () => "busy",
    beginTick: () => {
      guardBegun += 1;
      return () => {
        guardFinished += 1;
      };
    },
    buildTimeInfo: (t) => t,
  };

  const app = express();
  app.use(express.json());
  app.use("/api/fastforward", createFastForwardRouter(deps));

  return {
    app,
    getTime: () => ({ ...time }),
    getTickCalls: () => tickCalls,
    getGuardCounts: () => ({ begun: guardBegun, finished: guardFinished }),
  };
}

describe("POST /api/fastforward/skip-to-morning", () => {
  it("从 {day1, tick0}（cycleTicks=8）推进整整一日到 {day2, tick0}", async () => {
    const world = makeFakeWorld({ cycleTicks: 8 });
    const res = await request(world.app).post("/api/fastforward/skip-to-morning");
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.ticksAdvanced).toBe(8);
    expect(res.body.eventCount).toBe(16); // 每 tick 2 个事件照常统计
    expect(res.body.targetReached).toBe(true);
    expect(res.body.gameTime).toEqual({ day: 2, tick: 0 });
    expect(world.getTime()).toEqual({ day: 2, tick: 0 });
  });

  it("从 {day1, tick5} 出发只补 cycleTicks-5=3 个 tick", async () => {
    const world = makeFakeWorld({ cycleTicks: 8, start: { day: 1, tick: 5 } });
    const res = await request(world.app).post("/api/fastforward/skip-to-morning");
    expect(res.status).toBe(200);
    expect(res.body.ticksAdvanced).toBe(3);
    expect(res.body.targetReached).toBe(true);
    expect(world.getTime()).toEqual({ day: 2, tick: 0 });
  });

  it("每个 tick 都经活动守卫且配对释放", async () => {
    const world = makeFakeWorld({ cycleTicks: 8, start: { day: 1, tick: 6 } });
    await request(world.app).post("/api/fastforward/skip-to-morning");
    expect(world.getGuardCounts()).toEqual({ begun: 2, finished: 2 });
  });

  it("模拟忙时 409 且零推进（引擎调用 0 次）", async () => {
    const world = makeFakeWorld({ cycleTicks: 8, busy: true });
    const res = await request(world.app).post("/api/fastforward/skip-to-morning");
    expect(res.status).toBe(409);
    expect(world.getTickCalls()).toBe(0);
    expect(world.getTime()).toEqual({ day: 1, tick: 0 });
  });

  it("坏引擎（时间不走）在 cycleTicks+1 次后有界停止，targetReached=false", async () => {
    const world = makeFakeWorld({ cycleTicks: 8, broken: true });
    const res = await request(world.app).post("/api/fastforward/skip-to-morning");
    expect(res.status).toBe(200);
    expect(res.body.ticksAdvanced).toBe(9); // 硬上限 cycleTicks+1
    expect(res.body.targetReached).toBe(false);
    expect(world.getTickCalls()).toBe(9);
  });

  it("simulateTick 抛错 → 500（不吞异常），守卫仍配对释放", async () => {
    let begun = 0;
    let finished = 0;
    const failing: FastForwardDeps = {
      getCurrentTime: () => ({ day: 1, tick: 0 }),
      getCycleTicks: () => 8,
      simulateTick: async () => {
        throw new Error("boom");
      },
      isBusy: () => false,
      busyMessage: () => "busy",
      beginTick: () => {
        begun += 1;
        return () => {
          finished += 1;
        };
      },
      buildTimeInfo: (t) => t,
    };
    const app = express();
    app.use("/api/fastforward", createFastForwardRouter(failing));
    const res = await request(app).post("/api/fastforward/skip-to-morning");
    expect(res.status).toBe(500);
    expect(String(res.body.error)).toContain("boom");
    expect(begun).toBe(1);
    expect(finished).toBe(1);
  });
});

describe("ticksUntilNextMorning（纯函数）", () => {
  it("cycleTicks - tick，最少 1", () => {
    expect(ticksUntilNextMorning({ day: 1, tick: 0 }, 96)).toBe(96);
    expect(ticksUntilNextMorning({ day: 3, tick: 95 }, 96)).toBe(1);
    expect(ticksUntilNextMorning({ day: 1, tick: 96 }, 96)).toBe(1); // 异常输入钳制
  });
});
