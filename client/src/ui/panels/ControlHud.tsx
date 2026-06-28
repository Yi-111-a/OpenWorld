import { useEffect, useState } from "react";
import type Phaser from "phaser";

// WX-MOVE-REQ-001 — 接管/释放 HUD + 控制提示。
// 选中某角色后显示「接管」按钮；接管后显示控制提示与「释放」按钮。
// 通过共享 EventBus 与 Phaser 场景里的 PlayerController 通信（control_take / control_release / control_changed）。

interface ControlHudProps {
  eventBus: Phaser.Events.EventEmitter;
  selectedCharId: string | null;
}

interface ControlledInfo {
  id: string;
  name: string | null;
}

export function ControlHud({ eventBus, selectedCharId }: ControlHudProps) {
  const [controlled, setControlled] = useState<ControlledInfo | null>(null);

  useEffect(() => {
    const onChanged = (payload: { characterId: string | null; name: string | null }) => {
      setControlled(payload.characterId ? { id: payload.characterId, name: payload.name } : null);
    };
    eventBus.on("control_changed", onChanged);
    return () => {
      eventBus.off("control_changed", onChanged);
    };
  }, [eventBus]);

  const wrapStyle: React.CSSProperties = {
    position: "absolute",
    bottom: 24,
    left: "50%",
    transform: "translateX(-50%)",
    pointerEvents: "auto",
    zIndex: 40,
    display: "flex",
    gap: 12,
    alignItems: "center",
  };

  const pillStyle: React.CSSProperties = {
    background: "rgba(20, 24, 32, 0.85)",
    color: "#ffe066",
    borderRadius: 10,
    padding: "8px 14px",
    fontSize: 14,
    fontFamily: "'PingFang SC', 'Microsoft YaHei', sans-serif",
    border: "1px solid rgba(255, 224, 102, 0.5)",
    boxShadow: "0 2px 10px rgba(0,0,0,0.4)",
  };

  const buttonStyle: React.CSSProperties = {
    background: "#ffe066",
    color: "#1a1d24",
    border: "none",
    borderRadius: 8,
    padding: "8px 14px",
    fontSize: 14,
    fontWeight: 700,
    cursor: "pointer",
  };

  if (controlled) {
    return (
      <div style={wrapStyle} data-testid="control-hud">
        <div
          style={pillStyle}
          data-testid="control-active"
          data-controlled-id={controlled.id}
        >
          🎮 控制中：{controlled.name ?? controlled.id} — WASD/方向键移动 · 点击地面寻路 · 双击角色或 Esc 释放
        </div>
        <button
          type="button"
          style={buttonStyle}
          data-testid="release-control"
          onClick={() => eventBus.emit("control_release")}
        >
          释放
        </button>
      </div>
    );
  }

  if (selectedCharId) {
    return (
      <div style={wrapStyle} data-testid="control-hud">
        <button
          type="button"
          style={buttonStyle}
          data-testid="take-control"
          data-target-id={selectedCharId}
          onClick={() => eventBus.emit("control_take", selectedCharId)}
        >
          接管「{selectedCharId}」·（也可双击角色）
        </button>
      </div>
    );
  }

  return null;
}
