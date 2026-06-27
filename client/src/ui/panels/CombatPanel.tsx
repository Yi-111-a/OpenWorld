import { useCallback, useEffect, useState } from "react";
import type Phaser from "phaser";
import { apiClient } from "../services/api-client";

// WX-COMBAT-REQ-004 — 战斗面板。
// 接管某角色后单击另一个角色 → 显示其生命值 + 「⚔️ 攻击」按钮；攻击经 POST /api/attack（命令+规则+事件）落库。
// 权威 hp 变化全在服务端（core/combat.resolveAttack → 单事务），本面板只读 + 触发命令、展示结果。

interface CombatPanelProps {
  eventBus: Phaser.Events.EventEmitter;
  selectedCharId: string | null;
}

function readControlledId(): string | null {
  const c = (window as unknown as { __WX_CONTROL__?: { id: string } | null }).__WX_CONTROL__;
  return c?.id ?? null;
}

export function CombatPanel({ eventBus, selectedCharId }: CombatPanelProps) {
  const [attackerId, setAttackerId] = useState<string | null>(readControlledId());
  const [hp, setHp] = useState<number | null>(null);
  const [status, setStatus] = useState<string>("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onChanged = (payload: { characterId: string | null }) => setAttackerId(payload.characterId);
    eventBus.on("control_changed", onChanged);
    return () => {
      eventBus.off("control_changed", onChanged);
    };
  }, [eventBus]);

  const refreshHp = useCallback(async () => {
    if (!selectedCharId || !attackerId || selectedCharId === attackerId) {
      setHp(null);
      return;
    }
    try {
      const n = await apiClient.getNeeds(selectedCharId);
      setHp(n.hp);
      setStatus("");
    } catch {
      setHp(null);
    }
  }, [selectedCharId, attackerId]);

  useEffect(() => {
    void refreshHp();
  }, [refreshHp]);

  const handleAttack = useCallback(async () => {
    if (!selectedCharId || !attackerId) return;
    setBusy(true);
    try {
      const r = await apiClient.attack(attackerId, selectedCharId);
      if (r.ok) {
        setHp(r.targetHpAfter ?? hp);
        setStatus(r.defeated ? `击败！造成 ${r.damage} 伤害` : `命中，造成 ${r.damage} 伤害（剩 ❤️${r.targetHpAfter}）`);
        eventBus.emit("needs_refresh");
      } else {
        const msg: Record<string, string> = {
          cross_map: "不在同一张地图",
          out_of_range: "离目标太远，先走近些",
          target_defeated: "目标已被击败",
          attacker_defeated: "你已倒下，无法攻击",
          self_target: "不能攻击自己",
          not_controlled: "需先接管一个角色",
        };
        setStatus(`打不中：${msg[r.code ?? ""] ?? r.error ?? r.code ?? "未知"}`);
      }
    } finally {
      setBusy(false);
    }
  }, [selectedCharId, attackerId, hp, eventBus]);

  // 仅在"已接管 + 选中另一个角色"时显示。
  if (!attackerId || !selectedCharId || selectedCharId === attackerId || hp === null) return null;

  const pct = Math.max(0, Math.min(100, hp));

  return (
    <div style={wrapStyle} data-testid="combat-panel">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 8 }}>
        <span style={{ fontWeight: 700 }}>⚔️ 战斗</span>
        <span data-testid="combat-target-hp" style={{ color: "#ff8f7a" }}>❤️ {hp}/100</span>
      </div>
      <div style={hpTrackStyle}>
        <div style={{ ...hpFillStyle, width: `${pct}%` }} />
      </div>
      <button
        type="button"
        style={{ ...attackBtnStyle, opacity: busy || hp <= 0 ? 0.5 : 1, cursor: busy || hp <= 0 ? "not-allowed" : "pointer" }}
        data-testid="combat-attack"
        disabled={busy || hp <= 0}
        onClick={() => void handleAttack()}
      >
        {hp <= 0 ? "已被击败" : "⚔️ 攻击"}
      </button>
      {status && (
        <div style={statusStyle} data-testid="combat-status">
          {status}
        </div>
      )}
    </div>
  );
}

const wrapStyle: React.CSSProperties = {
  position: "absolute",
  top: "calc(var(--top-ui-offset, 52px) + 16px)",
  right: 16,
  width: 220,
  pointerEvents: "auto",
  zIndex: 45,
  background: "rgba(28, 20, 22, 0.92)",
  color: "#f0f0f0",
  borderRadius: 12,
  padding: 14,
  fontSize: 14,
  fontFamily: "'PingFang SC', 'Microsoft YaHei', sans-serif",
  border: "1px solid rgba(255, 143, 122, 0.5)",
  boxShadow: "0 4px 16px rgba(0,0,0,0.5)",
};

const hpTrackStyle: React.CSSProperties = {
  height: 8,
  borderRadius: 6,
  background: "rgba(255,255,255,0.12)",
  overflow: "hidden",
  marginBottom: 10,
};

const hpFillStyle: React.CSSProperties = {
  height: "100%",
  background: "linear-gradient(90deg,#ff5b5b,#ff8f7a)",
  transition: "width 0.25s ease",
};

const attackBtnStyle: React.CSSProperties = {
  width: "100%",
  background: "#ff6b5b",
  color: "#2a0f0c",
  border: "none",
  borderRadius: 8,
  padding: "7px 0",
  fontWeight: 700,
  fontSize: 14,
};

const statusStyle: React.CSSProperties = {
  marginTop: 10,
  padding: "6px 10px",
  borderRadius: 8,
  background: "rgba(255,143,122,0.14)",
  color: "#ffd9cf",
  fontSize: 13,
};
