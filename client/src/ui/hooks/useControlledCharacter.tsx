import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { useEventBus } from "./useEventBus";

// THE single source of truth for the controlled character id in the React HUD.
// Subscribes to `control_changed` exactly once (in the provider) and seeds from
// window.__WX_CONTROL__. Replaces the per-panel duplicate listeners that the
// legacy NeedsHud/QuestPanel/ShopPanel/CombatPanel each had. Does NOT call
// /api/control or /api/release and never mutates Phaser.

function readControlledId(): string | null {
  if (typeof window === "undefined") return null;
  const c = (window as unknown as { __WX_CONTROL__?: { id: string } | null })
    .__WX_CONTROL__;
  return c?.id ?? null;
}

const ControlledCharacterContext = createContext<string | null>(null);

export function ControlledCharacterProvider({ children }: { children: ReactNode }) {
  const bus = useEventBus();
  const [id, setId] = useState<string | null>(() => readControlledId());

  useEffect(() => {
    const apply = (next: string | null) =>
      setId((prev) => (prev === next ? prev : next)); // update only on change
    const onChanged = (payload: { characterId: string | null; name?: string | null }) =>
      apply(payload?.characterId ?? null);

    bus.on("control_changed", onChanged);
    // Re-sync in case control changed between initial render and subscription
    // (also covers React StrictMode's double-mount cleanly — symmetric on/off).
    apply(readControlledId());
    return () => {
      bus.off("control_changed", onChanged);
    };
  }, [bus]);

  return (
    <ControlledCharacterContext.Provider value={id}>
      {children}
    </ControlledCharacterContext.Provider>
  );
}

/** Read the current controlled character id (null when not possessing). */
export function useControlledCharacterId(): string | null {
  return useContext(ControlledCharacterContext);
}
