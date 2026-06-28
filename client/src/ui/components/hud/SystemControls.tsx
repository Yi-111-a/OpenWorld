import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PixelIconButton, UiIcon } from "../primitives";
import { LanguageToggle } from "../LanguageToggle";
import { SpeedMenu } from "../system/SpeedMenu";
import { useSimulationStatus } from "../../hooks/useSimulationStatus";
import { useHudUiActions } from "../../state/HudUiProvider";
import "./hud.css";

/**
 * Top-right system controls: run/pause, speed, system menu, language. Reuses the
 * real auto-play / tick-interval mechanisms (via useSimulationStatus). The
 * run/pause button is debounced so a rapid double-click can't double-toggle.
 */
export function SystemControls() {
  const { t } = useTranslation();
  const { status, autoPlay, toggleAutoPlay } = useSimulationStatus();
  const { toggleSystemMenu } = useHudUiActions();
  const [pending, setPending] = useState(false);
  const pendingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const running = status === "running" || (autoPlay && status !== "paused");

  const onTogglePlay = () => {
    if (pending) return;
    setPending(true);
    toggleAutoPlay();
    if (pendingTimer.current) clearTimeout(pendingTimer.current);
    pendingTimer.current = setTimeout(() => setPending(false), 400);
  };

  return (
    <div className="wx-sysctl">
      <PixelIconButton
        aria-label={running ? t("ui.hud.paused") : t("ui.hud.running")}
        tooltip={running ? t("ui.hud.paused") : t("ui.hud.running")}
        disabled={pending}
        icon={<UiIcon name={running ? "pause" : "play"} decorative size="sm" />}
        onClick={onTogglePlay}
      />
      <SpeedMenu />
      <PixelIconButton
        aria-label={t("ui.hud.systemMenu")}
        tooltip={t("ui.hud.systemMenu")}
        icon={<UiIcon name="menu" decorative size="sm" />}
        onClick={toggleSystemMenu}
      />
      <LanguageToggle />
    </div>
  );
}
