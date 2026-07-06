import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import type Phaser from "phaser";

// WX-UX-REQ-005（WX-UX-AC-005c）/ WX-UX-TEST-005 —— 回归：快进降级 tick 不触发单事件 emit
// （即 handleDialogue/showBubble 全程不会被调用，气泡自然不出现）。
// 复用既有 WX-UX-REQ-001 降级路径（PlaybackController.devAdvanceTick），
// 这里用 mock apiClient 隔离网络层，只断言 "event" 监听器的调用次数。
//
// PlaybackController 只用到 Phaser.Events.EventEmitter 的 emit/on/once（Node EventEmitter
// API 兼容子集，PlaybackController extends 该类）。真实 Phaser 在 jsdom 下加载会触发 canvas
// 特性探测（无 canvas polyfill 时会抛错，且与本测试的断言目标无关）——mock "phaser" 模块，
// 只提供 Events.EventEmitter（= Node EventEmitter 的最小包装），其余符号本文件不需要。
vi.mock("phaser", async () => {
  const { EventEmitter: NodeEventEmitter } = await import("node:events");
  class MockEventEmitter extends NodeEventEmitter {}
  return {
    default: { Events: { EventEmitter: MockEventEmitter } },
    Events: { EventEmitter: MockEventEmitter },
  };
});

vi.mock("../ui/services/api-client", () => ({
  apiClient: {
    getWorldTime: vi.fn().mockResolvedValue({ day: 1, tick: 0, timeString: "08:00", period: "上午" }),
    getWorldInfo: vi.fn().mockResolvedValue({ sceneConfig: {}, currentWorldId: "w1", currentTimelineId: "t1" }),
    simulateTick: vi.fn().mockResolvedValue({
      ok: true,
      gameTime: { day: 1, tick: 1, timeString: "08:15", period: "上午" },
      eventCount: 2,
      events: [
        { id: "e1", type: "dialogue", gameDay: 1, gameTick: 1, data: {} },
        { id: "e2", type: "movement", gameDay: 1, gameTick: 1, data: {} },
      ],
    }),
  },
}));

import { PlaybackController } from "./PlaybackController";

describe("PlaybackController 降级路径回归（WX-UX-AC-005c）", () => {
  let bus: Phaser.Events.EventEmitter;
  let controller: PlaybackController;

  beforeEach(() => {
    bus = new EventEmitter() as unknown as Phaser.Events.EventEmitter;
    controller = new PlaybackController(bus);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("×16 档（188ms，降级）：devAdvanceTick 不触发 'event' 监听器（气泡不出现）", async () => {
    await controller.initialize();
    controller.setTickIntervalMs(188);

    const eventListener = vi.fn();
    controller.on("event", eventListener);

    await controller.devAdvanceTick();

    expect(eventListener).not.toHaveBeenCalled();
  });

  it("×1 档（3000ms，不降级）：devAdvanceTick 正常触发 'event' 监听器（对照组）", async () => {
    await controller.initialize();
    controller.setTickIntervalMs(3000);

    const eventListener = vi.fn();
    controller.on("event", eventListener);
    // 非降级路径会等待 "tick_playback_complete"（真实场景由 WorldScene 播放完气泡后 emit）；
    // 这里异步模拟该信号（下一轮微任务后触发，确保 devAdvanceTick 内部的 .once 已注册），
    // 只验证本测试关心的 "event" 触发次数，不测整条播放收尾时序。
    setTimeout(() => (bus as unknown as EventEmitter).emit("tick_playback_complete"), 0);

    await controller.devAdvanceTick();

    expect(eventListener).toHaveBeenCalledTimes(2);
  });

  // 切图=整页重载会重建 PlaybackController；getAutoPlay() 是重载前读出"是否在自动播放"
  // 供 WorldScene 记到 sessionStorage、重载后 resume() 恢复的依据（见 autoplay-reload-restore.ts）。
  it("getAutoPlay() 反映 setAutoPlay/resume/pause 的实际状态", async () => {
    await controller.initialize();
    expect(controller.getAutoPlay()).toBe(false); // 初始不自动播放

    controller.setAutoPlay(true);
    expect(controller.getAutoPlay()).toBe(true);

    controller.pause();
    expect(controller.getAutoPlay()).toBe(false);

    controller.resume();
    expect(controller.getAutoPlay()).toBe(true);
  });
});
