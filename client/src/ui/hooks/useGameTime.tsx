import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import type { WorldTimeInfo } from "../../types/api";
import { apiClient } from "../services/api-client";
import { useEventBus } from "./useEventBus";

// The single HUD-side listener for `time_update`. Seeds once from
// apiClient.getWorldTime(). Provided via context so only consumers (e.g.
// WorldStatusCard) re-render each tick — not the whole HUD tree.

const DEFAULT_TIME: WorldTimeInfo = {
  day: 1,
  tick: 0,
  timeString: "08:00",
  period: "",
};

const GameTimeContext = createContext<WorldTimeInfo>(DEFAULT_TIME);

export function GameTimeProvider({ children }: { children: ReactNode }) {
  const bus = useEventBus();
  const [time, setTime] = useState<WorldTimeInfo>(DEFAULT_TIME);

  useEffect(() => {
    let cancelled = false;
    const onTime = (t: WorldTimeInfo) => setTime(t);
    bus.on("time_update", onTime);
    // Seed initial value (best-effort; the first time_update will overwrite).
    apiClient
      .getWorldTime()
      .then((t) => {
        if (!cancelled) setTime((prev) => (prev === DEFAULT_TIME ? t : prev));
      })
      .catch(() => {
        /* keep default until first time_update */
      });
    return () => {
      cancelled = true;
      bus.off("time_update", onTime);
    };
  }, [bus]);

  return (
    <GameTimeContext.Provider value={time}>{children}</GameTimeContext.Provider>
  );
}

export function useGameTime(): WorldTimeInfo {
  return useContext(GameTimeContext);
}
