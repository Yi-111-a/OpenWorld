import { useEffect, useRef, useState } from "react";
import type Phaser from "phaser";
import { apiClient } from "../services/api-client";
import type { NeedsInfo } from "../../types/api";

// WX-NEED-REQ-004 — 被控角色的数值 HUD：❤️ 生命 / ⚡ 体力 两条状态条。
// 轮询 GET /api/needs，并把体力广播给 PlayerController（needs_update）以驱动"体力0→跑不动"软惩罚。
// 监听 needs_refresh（用物品后）做即时刷新。

interface NeedsHudProps {
  eventBus: Phaser.Events.EventEmitter;
}

const POLL_MS = 2000;

export function NeedsHud({ eventBus }: NeedsHudProps) {
  const [controlledId, setControlledId] = useState<string | null>(null);
  const [needs, setNeeds] = useState<NeedsInfo | null>(null);
  const controlledRef = useRef<string | null>(null);

  useEffect(() => {
    const onChanged = (payload: { characterId: string | null }) => {
      controlledRef.current = payload.characterId;
      setControlledId(payload.characterId);
      if (!payload.characterId) setNeeds(null);
    };
    eventBus.on("control_changed", onChanged);
    return () => {
      eventBus.off("control_changed", onChanged);
    };
  }, [eventBus]);

  useEffect(() => {
    let cancelled = false;
    const fetchNeeds = async () => {
      const id = controlledRef.current;
      if (!id) return;
      try {
        const n = await apiClient.getNeeds(id);
        if (cancelled || controlledRef.current !== id) return;
        setNeeds(n);
        eventBus.emit("needs_update", { characterId: id, hp: n.hp, stamina: n.stamina });
      } catch {
        // 忽略瞬时失败，下次轮询重试。
      }
    };

    void fetchNeeds();
    const timer = window.setInterval(fetchNeeds, POLL_MS);
    const onRefresh = () => void fetchNeeds();
    eventBus.on("needs_refresh", onRefresh);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      eventBus.off("needs_refresh", onRefresh);
    };
  }, [controlledId, eventBus]);

  if (!controlledId || !needs) return null;

  const max = needs.max || 100;
  const depleted = needs.stamina <= 0;

  return (
    <div style={wrapStyle} data-testid="needs-hud">
      <Bar label="❤️" color="#ff6b6b" value={needs.hp} max={max} testid="needs-hp" />
      <Bar label="⚡" color="#ffd166" value={needs.stamina} max={max} testid="needs-stamina" />
      {depleted && (
        <span style={hintStyle} data-testid="stamina-depleted">
          体力耗尽 · 跑不动了
        </span>
      )}
    </div>
  );
}

function Bar({ label, color, value, max, testid }: { label: string; color: string; value: number; max: number; testid: string }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div style={barRowStyle} data-testid={testid} data-value={value}>
      <span style={{ width: 18, textAlign: "center" }}>{label}</span>
      <div style={barTrackStyle}>
        <div style={{ ...barFillStyle, width: `${pct}%`, background: color }} />
      </div>
      <span style={{ width: 30, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{value}</span>
    </div>
  );
}

const wrapStyle: React.CSSProperties = {
  position: "absolute",
  bottom: 76,
  left: "50%",
  transform: "translateX(-50%)",
  pointerEvents: "none",
  zIndex: 39,
  display: "flex",
  flexDirection: "column",
  gap: 4,
  background: "rgba(20, 24, 32, 0.8)",
  borderRadius: 10,
  padding: "8px 12px",
  border: "1px solid rgba(255,255,255,0.12)",
  fontFamily: "'PingFang SC', 'Microsoft YaHei', sans-serif",
  color: "#e8edf2",
  fontSize: 13,
};

const barRowStyle: React.CSSProperties = { display: "flex", alignItems: "center", gap: 8 };
const barTrackStyle: React.CSSProperties = { width: 140, height: 10, borderRadius: 6, background: "rgba(255,255,255,0.14)", overflow: "hidden" };
const barFillStyle: React.CSSProperties = { height: "100%", borderRadius: 6, transition: "width 0.25s ease" };
const hintStyle: React.CSSProperties = { color: "#ffb4b4", fontSize: 12, textAlign: "center", marginTop: 2 };
