import { describe, it, expect } from "vitest";
import { fireEvent } from "@testing-library/react";
import { SystemControls } from "../SystemControls";
import { FakeBus, renderHud } from "./_helpers";

describe("SystemControls", () => {
  it("emits the real set_tick_interval for a chosen speed (3000/mult)", () => {
    const bus = new FakeBus();
    const ticks: number[] = [];
    bus.on("set_tick_interval", (v) => ticks.push(v as number));
    const { getByText } = renderHud(<SystemControls />, { bus });
    fireEvent.click(getByText("×2"));
    expect(ticks.at(-1)).toBe(1500);
    fireEvent.click(getByText("×0.5"));
    expect(ticks.at(-1)).toBe(6000);
  });

  it("toggles auto-play via the existing set_auto_play event", () => {
    const bus = new FakeBus();
    const auto: boolean[] = [];
    bus.on("set_auto_play", (v) => auto.push(v as boolean));
    const { container } = renderHud(<SystemControls />, { bus });
    const playBtn = container
      .querySelector('[data-icon="play"]')!
      .closest("button")!;
    fireEvent.click(playBtn);
    expect(auto.at(-1)).toBe(true);
  });
});
