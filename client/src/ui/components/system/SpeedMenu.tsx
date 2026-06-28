import { useTranslation } from "react-i18next";
import {
  SPEED_MULTIPLIERS,
  useSimulationStatus,
} from "../../hooks/useSimulationStatus";
import "../hud/hud.css";

// Segmented speed control using ONLY the project's real multipliers. Emits the
// existing `set_tick_interval` via useSimulationStatus().setSpeed — no new
// command, no redefined semantics.
export function SpeedMenu() {
  const { t } = useTranslation();
  const { speed, setSpeed } = useSimulationStatus();
  return (
    <div className="wx-speed" role="group" aria-label={t("ui.hud.speed")}>
      {SPEED_MULTIPLIERS.map((m) => (
        <button
          key={m}
          type="button"
          className="wx-speed__btn"
          aria-pressed={speed === m}
          aria-label={`${t("ui.hud.speed")} ×${m}`}
          onClick={() => setSpeed(m)}
        >
          ×{m}
        </button>
      ))}
    </div>
  );
}
