import { describe, it, expect, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type { ReactNode } from "react";
import { EventBusProvider } from "../useEventBus";
import {
  ControlledCharacterProvider,
  useControlledCharacterId,
} from "../useControlledCharacter";
import { FakeBus, setControlled } from "../../components/hud/__tests__/_helpers";

function wrap(bus: FakeBus) {
  return ({ children }: { children: ReactNode }) => (
    <EventBusProvider eventBus={bus as never}>
      <ControlledCharacterProvider>{children}</ControlledCharacterProvider>
    </EventBusProvider>
  );
}

describe("useControlledCharacter", () => {
  beforeEach(() => setControlled(null));

  it("seeds from __WX_CONTROL__ and updates on control_changed", () => {
    setControlled("hero");
    const bus = new FakeBus();
    const { result } = renderHook(() => useControlledCharacterId(), {
      wrapper: wrap(bus),
    });
    expect(result.current).toBe("hero");
    act(() => bus.emit("control_changed", { characterId: "other" }));
    expect(result.current).toBe("other");
    act(() => bus.emit("control_changed", { characterId: null }));
    expect(result.current).toBeNull();
  });

  it("registers exactly ONE control_changed listener and cleans it up", () => {
    const bus = new FakeBus();
    const { unmount } = renderHook(() => useControlledCharacterId(), {
      wrapper: wrap(bus),
    });
    expect(bus.listenerCount("control_changed")).toBe(1);
    unmount();
    expect(bus.listenerCount("control_changed")).toBe(0);
  });
});
