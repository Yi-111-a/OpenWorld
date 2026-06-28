import { memo } from "react";
import { useTranslation } from "react-i18next";
import { worldxWoodAssets } from "../../theme/worldx-wood-assets";
import { NineSliceFrame, PixelBadge, UiIcon } from "../primitives";
import { useGameTime } from "../../hooks/useGameTime";
import { useSimulationStatus } from "../../hooks/useSimulationStatus";
import { useWorldInfo } from "../../queries/world-queries";
import "./hud.css";

// A clean rectangular parchment frame. (The dedicated world-status-frame art
// bakes in a left socket + right slots, which crowd free-form text — so we use
// a plain frame and lay the content out ourselves.)
const FRAME = worldxWoodAssets.panels.toastFrame;

/**
 * Top-left world status: name, day/time/period, run state and speed. Data comes
 * from hooks/queries (no direct eventBus subscription). Memoised so it does not
 * re-render on needs/inventory updates (it consumes none of those).
 */
export const WorldStatusCard = memo(function WorldStatusCard() {
  const { t } = useTranslation();
  const { data: world, isError } = useWorldInfo();
  const time = useGameTime();
  const { status, autoPlay, speed } = useSimulationStatus();

  const running = status === "running" || (autoPlay && status !== "paused");
  const name = world?.worldName?.trim() || t("ui.hud.world");

  return (
    <NineSliceFrame
      asset={FRAME}
      className="wx-wsc"
      minWidth={240}
      minHeight={104}
      contentPadding="14px 20px 8px"
      style={{ maxWidth: 340 }}
    >
      <div className="wx-wsc__row">
        <div className="wx-wsc__thumb">
          <UiIcon name="worldMap" decorative size="md" />
        </div>
        <div className="wx-wsc__main">
          {/* Native title only (no hover bubble — a HUD card sits under the
              cursor, so a tooltip would visibly duplicate the name + its frame). */}
          <div className="wx-wsc__name wx-truncate" title={name}>
            {name}
          </div>
          <div className="wx-wsc__meta">
            <span>{t("ui.hud.day", { day: time.day })}</span>
            <span>{time.timeString}</span>
            {time.period ? <span>{time.period}</span> : null}
          </div>
        </div>
      </div>
      <div className="wx-wsc__status">
        <PixelBadge variant={running ? "friendly" : "neutral"}>
          {running ? t("ui.hud.running") : t("ui.hud.paused")}
        </PixelBadge>
        <span className="wx-wsc__speed">×{speed}</span>
        {isError ? (
          <span className="wx-wsc__speed" title={t("ui.common.retry")}>
            ⚠
          </span>
        ) : null}
      </div>
    </NineSliceFrame>
  );
});
