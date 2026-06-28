import { describe, it, expect } from "vitest";
import type { ReactNode } from "react";
import { renderHook, act } from "@testing-library/react";
import { EventBusProvider } from "../../hooks/useEventBus";
import {
  InteractionPauseProvider,
  useInteractionPause,
} from "../InteractionPauseProvider";

class FakeBus {
  private m = new Map<string, Set<(...a: unknown[]) => void>>();
  on(e: string, f: (...a: unknown[]) => void) {
    (this.m.get(e) ?? this.m.set(e, new Set()).get(e)!).add(f);
    return this;
  }
  off(e: string, f: (...a: unknown[]) => void) {
    this.m.get(e)?.delete(f);
    return this;
  }
  emit(e: string, ...a: unknown[]) {
    this.m.get(e)?.forEach((f) => f(...a));
    return true;
  }
}

function setup() {
  const bus = new FakeBus();
  const freeze: boolean[] = [];
  bus.on("dialogue_active", (v) => freeze.push(v as boolean));
  const wrapper = ({ children }: { children: ReactNode }) => (
    <EventBusProvider eventBus={bus as never}>
      <InteractionPauseProvider>{children}</InteractionPauseProvider>
    </EventBusProvider>
  );
  const { result } = renderHook(() => useInteractionPause(), { wrapper });
  return { bus, freeze, pause: result };
}

describe("InteractionPauseProvider (ref-counted world pause)", () => {
  it("emits dialogue_active only on the 0↔active edge", () => {
    const { freeze, pause } = setup();
    act(() => pause.current.acquire("dialogue"));
    expect(freeze).toEqual([true]);
    act(() => pause.current.release("dialogue"));
    expect(freeze).toEqual([true, false]);
  });

  it("a dialogue→shop handoff never resumes the world for a frame", () => {
    const { freeze, pause } = setup();
    act(() => pause.current.acquire("dialogue")); // dialogue opens → freeze
    act(() => pause.current.acquire("shop")); // shop opens before dialogue closes
    act(() => pause.current.release("dialogue")); // dialogue finalises
    // Still exactly one freeze edge — the world never resumed.
    expect(freeze).toEqual([true]);
    expect(pause.current.isPaused()).toBe(true);
    act(() => pause.current.release("shop")); // shop closes
    expect(freeze).toEqual([true, false]);
  });

  it("double acquire / release of the same owner is idempotent", () => {
    const { freeze, pause } = setup();
    act(() => pause.current.acquire("shop"));
    act(() => pause.current.acquire("shop"));
    expect(freeze).toEqual([true]);
    act(() => pause.current.release("shop"));
    act(() => pause.current.release("shop"));
    expect(freeze).toEqual([true, false]);
  });

  it("map_changed drops every lease and resumes the world", () => {
    const { bus, freeze, pause } = setup();
    act(() => pause.current.acquire("dialogue"));
    act(() => pause.current.acquire("shop"));
    expect(freeze).toEqual([true]);
    act(() => bus.emit("map_changed", { mapId: "town-2" }));
    expect(freeze).toEqual([true, false]);
    expect(pause.current.isPaused()).toBe(false);
  });
});
