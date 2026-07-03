import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useEventBus } from "./useEventBus";

// Bridges the existing `simulation_status` / `playback_state` events and is the
// single HUD source for the auto-play toggle and speed. It REUSES the existing
// mechanisms (`set_auto_play`, `set_tick_interval`) — it does not invent new
// commands or redefine speed semantics (base tick = 3000ms; multipliers below).

export type SimStatus = "idle" | "running" | "pausing" | "paused" | "error";

/** Real, project-supported speed multipliers (mirrors the legacy TopBar).
 *  WX-UX-REQ-001：新增快进档 ×8/×16（间隔 375/188ms，触发演出降级，见 playback-degrade.ts）。 */
export const SPEED_MULTIPLIERS = [0.5, 1, 2, 8, 16] as const;
export type SpeedMultiplier = (typeof SPEED_MULTIPLIERS)[number];
const BASE_TICK_MS = 3000;

export interface SimulationStatusValue {
  status: SimStatus;
  autoPlay: boolean;
  isReplaying: boolean;
  speed: SpeedMultiplier;
  setAutoPlay: (on: boolean) => void;
  toggleAutoPlay: () => void;
  setSpeed: (mult: SpeedMultiplier) => void;
}

interface CoreState {
  status: SimStatus;
  autoPlay: boolean;
  isReplaying: boolean;
  speed: SpeedMultiplier;
}

const DEFAULT_CORE: CoreState = {
  status: "idle",
  autoPlay: false,
  isReplaying: false,
  speed: 1,
};

const SimulationStatusContext = createContext<SimulationStatusValue | null>(null);

export function SimulationStatusProvider({ children }: { children: ReactNode }) {
  const bus = useEventBus();
  const [core, setCore] = useState<CoreState>(DEFAULT_CORE);

  useEffect(() => {
    const onStatus = (p: { status?: SimStatus }) => {
      if (p?.status) setCore((v) => ({ ...v, status: p.status as SimStatus }));
    };
    const onPlayback = (p: { autoPlay?: boolean }) => {
      if (p?.autoPlay != null)
        setCore((v) => ({ ...v, autoPlay: Boolean(p.autoPlay) }));
    };
    const onReplay = (p: { active: boolean }) =>
      setCore((v) => ({ ...v, isReplaying: Boolean(p?.active) }));

    bus.on("simulation_status", onStatus);
    bus.on("playback_state", onPlayback);
    bus.on("set_replay_mode", onReplay);
    return () => {
      bus.off("simulation_status", onStatus);
      bus.off("playback_state", onPlayback);
      bus.off("set_replay_mode", onReplay);
    };
  }, [bus]);

  const setAutoPlay = useCallback(
    (on: boolean) => bus.emit("set_auto_play", on),
    [bus],
  );
  const toggleAutoPlay = useCallback(
    () => bus.emit("set_auto_play", !core.autoPlay),
    [bus, core.autoPlay],
  );
  const setSpeed = useCallback(
    (mult: SpeedMultiplier) => {
      setCore((v) => ({ ...v, speed: mult }));
      bus.emit("set_tick_interval", Math.round(BASE_TICK_MS / mult));
    },
    [bus],
  );

  const value = useMemo<SimulationStatusValue>(
    () => ({ ...core, setAutoPlay, toggleAutoPlay, setSpeed }),
    [core, setAutoPlay, toggleAutoPlay, setSpeed],
  );

  return (
    <SimulationStatusContext.Provider value={value}>
      {children}
    </SimulationStatusContext.Provider>
  );
}

export function useSimulationStatus(): SimulationStatusValue {
  const v = useContext(SimulationStatusContext);
  if (!v)
    throw new Error(
      "useSimulationStatus must be used within a <SimulationStatusProvider>",
    );
  return v;
}
