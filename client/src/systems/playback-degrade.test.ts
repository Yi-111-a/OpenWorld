import { describe, it, expect } from "vitest";
import {
  FAST_FORWARD_DEGRADE_THRESHOLD_MS,
  shouldDegradePlayback,
} from "./playback-degrade";

// WX-UX-REQ-001（WX-UX-AC-001b）/ WX-UX-TEST-001 —— 快进演出降级判定：
// 基准 3000ms/tick：×0.5→6000、×1→3000、×2→1500 不降级；×8→375、×16→188 降级。

describe("shouldDegradePlayback", () => {
  it("常速档（×0.5/×1/×2 → 6000/3000/1500ms）不降级", () => {
    expect(shouldDegradePlayback(6000)).toBe(false);
    expect(shouldDegradePlayback(3000)).toBe(false);
    expect(shouldDegradePlayback(1500)).toBe(false);
  });

  it("快进档（×8/×16 → 375/188ms）降级", () => {
    expect(shouldDegradePlayback(375)).toBe(true);
    expect(shouldDegradePlayback(188)).toBe(true);
  });

  it("阈值边界：恰为阈值不降级，低于阈值降级", () => {
    expect(FAST_FORWARD_DEGRADE_THRESHOLD_MS).toBe(1000);
    expect(shouldDegradePlayback(1000)).toBe(false);
    expect(shouldDegradePlayback(999)).toBe(true);
  });
});
