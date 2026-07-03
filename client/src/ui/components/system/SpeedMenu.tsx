import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  SPEED_MULTIPLIERS,
  useSimulationStatus,
} from "../../hooks/useSimulationStatus";
import { useEventBus } from "../../hooks/useEventBus";
import { apiClient } from "../../services/api-client";
import "../hud/hud.css";

// Segmented speed control using ONLY the project's real multipliers. Emits the
// existing `set_tick_interval` via useSimulationStatus().setSpeed — no new
// command, no redefined semantics.
// WX-UX-REQ-001/002：新增快进档 ×8/×16（触发演出降级，见 playback-degrade.ts）与
// 「跳到明早」按钮（POST /api/fastforward/skip-to-morning：服务端循环现有单步 tick
// 到下一游戏日 tick0；成功后 seek_time 对齐时钟 + scene_sync_characters 快照刷新）。
export function SpeedMenu() {
  const { t } = useTranslation();
  const { speed, setSpeed } = useSimulationStatus();
  const bus = useEventBus();
  const [skipBusy, setSkipBusy] = useState(false);
  const [skipError, setSkipError] = useState(false);

  const onSkipToMorning = async () => {
    if (skipBusy) return;
    setSkipBusy(true);
    setSkipError(false);
    // 先停自动播放，避免与批量推进并发触发服务端 409（忙碌守卫）。
    bus.emit("set_auto_play", false);
    try {
      const result = await apiClient.skipToMorning();
      bus.emit("seek_time", {
        day: result.gameTime.day,
        tick: result.gameTime.tick,
      });
      bus.emit("scene_sync_characters");
    } catch (err) {
      console.warn("[SpeedMenu] skip-to-morning failed:", err);
      setSkipError(true);
    } finally {
      setSkipBusy(false);
    }
  };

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
      <button
        type="button"
        className="wx-speed__btn"
        data-testid="skip-to-morning"
        disabled={skipBusy}
        aria-label={t("ui.hud.skipToMorning")}
        title={skipError ? t("ui.hud.skipFailed") : t("ui.hud.skipToMorning")}
        onClick={() => void onSkipToMorning()}
      >
        {skipBusy ? t("ui.hud.skipping") : t("ui.hud.skipToMorning")}
      </button>
    </div>
  );
}
