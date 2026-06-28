import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { useEventBus } from "../hooks/useEventBus";

// Ref-counted world-pause ownership (Phase 5/6). Before this, the dialogue
// provider toggled the WorldScene's `dialogue_active` boolean directly. Shop and
// quest-journal overlays must ALSO freeze the world, and a dialogue→shop
// transition must never resume the world for a single frame. So every blocking
// overlay acquires/releases a named lease here; the WorldScene contract
// (`dialogue_active` bus signal) is emitted ONLY on the 0↔active edge.
//
// Owners are de-duplicated by name, so a double acquire/release is harmless. A
// map change resets every lease (scenes rebuild) — overlays close themselves.

export type PauseOwner = "dialogue" | "shop" | "quest_journal";

export interface InteractionPause {
  acquire(owner: PauseOwner): void;
  release(owner: PauseOwner): void;
  /** Drop every lease (map change / teardown). */
  reset(): void;
  isPaused(): boolean;
}

const Ctx = createContext<InteractionPause | null>(null);

export function InteractionPauseProvider({ children }: { children: ReactNode }) {
  const bus = useEventBus();
  const owners = useRef<Set<PauseOwner>>(new Set());
  const emitted = useRef(false);

  const sync = useCallback(() => {
    const paused = owners.current.size > 0;
    if (paused !== emitted.current) {
      emitted.current = paused;
      // Same signal the WorldScene already consumes — only the edge is emitted.
      bus.emit("dialogue_active", paused);
    }
  }, [bus]);

  const api = useMemo<InteractionPause>(
    () => ({
      acquire: (o) => {
        owners.current.add(o);
        sync();
      },
      release: (o) => {
        owners.current.delete(o);
        sync();
      },
      reset: () => {
        if (owners.current.size === 0) return;
        owners.current.clear();
        sync();
      },
      isPaused: () => owners.current.size > 0,
    }),
    [sync],
  );

  useEffect(() => {
    const onMap = () => api.reset();
    bus.on("map_changed", onMap);
    return () => {
      bus.off("map_changed", onMap);
      api.reset();
    };
  }, [bus, api]);

  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

export function useInteractionPause(): InteractionPause {
  const v = useContext(Ctx);
  if (!v) throw new Error("useInteractionPause must be used within <InteractionPauseProvider>");
  return v;
}
