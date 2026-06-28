import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { useEventBus } from "./useEventBus";

// Bridges the existing `simulation_status` and `playback_state` events. Does
// NOT redefine speed semantics (speed is driven via `set_tick_interval` by the
// controls themselves) and does not change auto-play logic — it only reflects
// current state for display.

export type SimStatus = "idle" | "running" | "pausing" | "paused" | "error";

export interface SimulationStatusValue {
  status: SimStatus;
  autoPlay: boolean;
  isReplaying: boolean;
}

const DEFAULT: SimulationStatusValue = {
  status: "idle",
  autoPlay: false,
  isReplaying: false,
};

const SimulationStatusContext = createContext<SimulationStatusValue>(DEFAULT);

export function SimulationStatusProvider({ children }: { children: ReactNode }) {
  const bus = useEventBus();
  const [value, setValue] = useState<SimulationStatusValue>(DEFAULT);

  useEffect(() => {
    const onStatus = (p: { status?: SimStatus }) => {
      if (p?.status) setValue((v) => ({ ...v, status: p.status as SimStatus }));
    };
    const onPlayback = (p: { autoPlay?: boolean }) => {
      if (p?.autoPlay != null)
        setValue((v) => ({ ...v, autoPlay: Boolean(p.autoPlay) }));
    };
    const onReplay = (p: { active: boolean }) =>
      setValue((v) => ({ ...v, isReplaying: Boolean(p?.active) }));

    bus.on("simulation_status", onStatus);
    bus.on("playback_state", onPlayback);
    bus.on("set_replay_mode", onReplay);
    return () => {
      bus.off("simulation_status", onStatus);
      bus.off("playback_state", onPlayback);
      bus.off("set_replay_mode", onReplay);
    };
  }, [bus]);

  return (
    <SimulationStatusContext.Provider value={value}>
      {children}
    </SimulationStatusContext.Provider>
  );
}

export function useSimulationStatus(): SimulationStatusValue {
  return useContext(SimulationStatusContext);
}
