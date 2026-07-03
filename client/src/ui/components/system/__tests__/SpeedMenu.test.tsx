import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";
import { SpeedMenu } from "../SpeedMenu";
import { FakeBus, renderHud } from "../../hud/__tests__/_helpers";
import { apiClient } from "../../../services/api-client";

// WX-UX-REQ-001/002（WX-UX-AC-001a）/ WX-UX-TEST-001 —— 快进档 ×8/×16 与「跳到明早」：
// ×8 → set_tick_interval 375、×16 → 188（=round(3000/mult)）；
// 跳到明早：先停自动播放 → POST /api/fastforward/skip-to-morning →
// seek_time 对齐时钟 + scene_sync_characters 快照刷新。

vi.mock("../../../services/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../services/api-client")>();
  return {
    ...actual,
    apiClient: {
      ...actual.apiClient,
      skipToMorning: vi.fn(),
    },
  };
});

const skipToMorningMock = vi.mocked(apiClient.skipToMorning);

beforeEach(() => {
  skipToMorningMock.mockReset();
  skipToMorningMock.mockResolvedValue({
    ok: true,
    gameTime: { day: 2, tick: 0, timeString: "08:00", period: "清晨" },
    ticksAdvanced: 8,
    eventCount: 3,
    targetReached: true,
  });
});

describe("SpeedMenu 快进档", () => {
  it("渲染全部五档并为 ×8/×16 发出正确 set_tick_interval", () => {
    const bus = new FakeBus();
    const ticks: number[] = [];
    bus.on("set_tick_interval", (v) => ticks.push(v as number));
    const { getByText } = renderHud(<SpeedMenu />, { bus });

    for (const label of ["×0.5", "×1", "×2", "×8", "×16"]) {
      expect(getByText(label)).toBeInTheDocument();
    }

    fireEvent.click(getByText("×8"));
    expect(ticks.at(-1)).toBe(375);
    fireEvent.click(getByText("×16"));
    expect(ticks.at(-1)).toBe(188);
  });

  it("跳到明早：停自动播放 → 调端点 → seek_time + scene_sync_characters", async () => {
    const bus = new FakeBus();
    const autoPlay: boolean[] = [];
    const seeks: { day: number; tick: number }[] = [];
    let syncs = 0;
    bus.on("set_auto_play", (v) => autoPlay.push(v as boolean));
    bus.on("seek_time", (t) => seeks.push(t as { day: number; tick: number }));
    bus.on("scene_sync_characters", () => {
      syncs += 1;
    });

    const { getByTestId } = renderHud(<SpeedMenu />, { bus });
    fireEvent.click(getByTestId("skip-to-morning"));

    expect(autoPlay.at(-1)).toBe(false);
    await waitFor(() => expect(skipToMorningMock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(seeks.at(-1)).toEqual({ day: 2, tick: 0 }));
    expect(syncs).toBe(1);
  });

  it("端点失败：不发 seek_time / 不刷快照，按钮恢复可用（不吞异常）", async () => {
    skipToMorningMock.mockRejectedValueOnce(new Error("API 503"));
    const bus = new FakeBus();
    const seeks: unknown[] = [];
    bus.on("seek_time", (t) => seeks.push(t));

    const { getByTestId } = renderHud(<SpeedMenu />, { bus });
    const btn = getByTestId("skip-to-morning");
    fireEvent.click(btn);

    await waitFor(() => expect(skipToMorningMock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(btn).not.toBeDisabled());
    expect(seeks).toHaveLength(0);
  });
});
