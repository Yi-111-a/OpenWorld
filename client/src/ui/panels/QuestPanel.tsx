import { useCallback, useEffect, useState } from "react";
import type Phaser from "phaser";
import { apiClient } from "../services/api-client";
import type { QuestInfo } from "../../types/api";

// WX-QUEST-REQ-006 — 任务面板。接管某角色后打开「📜 任务」，列出该角色可见任务：
// 同图委托人的 offered（可接取）+ 自己 accepted（可交付）/ completed。权威变化全在服务端命令（/api/quest/accept|complete）落库，本面板只读+触发命令。

interface QuestPanelProps {
  eventBus: Phaser.Events.EventEmitter;
  // Additive bridge: when this nonce changes, the panel opens. Defaults to
  // undefined → existing self-toggle behaviour is unchanged. Used by the
  // redesigned HUD to open this legacy panel without altering its logic.
  openSignal?: number;
}

const GOLD = "🪙";
const STATUS_LABEL: Record<string, string> = { offered: "可接取", accepted: "进行中", completed: "已完成", failed: "失败" };
const TYPE_LABEL: Record<string, string> = { fetch: "采办", deliver: "送物", talk: "捎话" };

function readControlledId(): string | null {
  const c = (window as unknown as { __WX_CONTROL__?: { id: string } | null }).__WX_CONTROL__;
  return c?.id ?? null;
}

export function QuestPanel({ eventBus, openSignal }: QuestPanelProps) {
  const [controlledId, setControlledId] = useState<string | null>(readControlledId());
  const [open, setOpen] = useState(false);
  const [quests, setQuests] = useState<QuestInfo[]>([]);
  const [status, setStatus] = useState<string>("");

  // Open when the HUD bridge nonce changes (no-op when undefined).
  useEffect(() => {
    if (openSignal !== undefined) setOpen(true);
  }, [openSignal]);

  useEffect(() => {
    const onChanged = (payload: { characterId: string | null }) => setControlledId(payload.characterId);
    eventBus.on("control_changed", onChanged);
    return () => {
      eventBus.off("control_changed", onChanged);
    };
  }, [eventBus]);

  const refresh = useCallback(async () => {
    if (!controlledId) {
      setQuests([]);
      return;
    }
    try {
      const r = await apiClient.getQuests(controlledId);
      setQuests(r.quests || []);
    } catch {
      setQuests([]);
    }
  }, [controlledId]);

  useEffect(() => {
    if (open) void refresh();
  }, [open, refresh]);

  const handleAccept = useCallback(
    async (questId: string) => {
      if (!controlledId) return;
      const r = await apiClient.acceptQuest(questId, controlledId);
      if (r.ok) {
        setStatus("已接取任务");
        if (r.quests) setQuests(r.quests);
        else void refresh();
      } else {
        setStatus(r.error || "接取失败");
      }
    },
    [controlledId, refresh],
  );

  const handleComplete = useCallback(
    async (questId: string) => {
      if (!controlledId) return;
      const r = await apiClient.completeQuest(questId, controlledId);
      if (r.ok) {
        setStatus(`交付成功，获得 ${GOLD}${r.rewardGold ?? 0}`);
        if (r.quests) setQuests(r.quests);
        else void refresh();
      } else {
        setStatus(r.error || "条件未满足");
      }
    },
    [controlledId, refresh],
  );

  if (!controlledId) return null;

  return (
    <div style={{ position: "absolute", left: 16, bottom: 96, zIndex: 50 }}>
      <button
        data-testid="quest-toggle"
        onClick={() => setOpen((v) => !v)}
        style={{ padding: "6px 12px", borderRadius: 8, background: "#3b2f1a", color: "#f5e9c8", border: "1px solid #6b5a33", cursor: "pointer", fontSize: 14 }}
      >
        📜 任务{quests.length ? ` (${quests.length})` : ""}
      </button>
      {open && (
        <div
          data-testid="quest-panel"
          style={{ marginTop: 8, width: 340, maxHeight: 420, overflowY: "auto", background: "rgba(28,24,18,0.96)", color: "#f5e9c8", border: "1px solid #6b5a33", borderRadius: 10, padding: 12 }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <strong>任务委托</strong>
            <button data-testid="quest-refresh" onClick={() => void refresh()} style={{ background: "none", color: "#cbb98f", border: "none", cursor: "pointer" }}>刷新</button>
          </div>
          {status && <div data-testid="quest-status" style={{ fontSize: 12, color: "#a8d8a0", marginBottom: 8 }}>{status}</div>}
          {quests.length === 0 && <div style={{ fontSize: 13, color: "#9c8e6a" }}>当前没有可见任务。靠近有委托的人看看。</div>}
          {quests.map((q) => (
            <div key={q.id} data-testid={`quest-item-${q.id}`} style={{ borderTop: "1px solid #4a3f25", padding: "8px 0" }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ fontWeight: 600 }}>{q.title}</span>
                <span style={{ fontSize: 12, color: "#cbb98f" }}>{TYPE_LABEL[q.type] ?? q.type} · {STATUS_LABEL[q.status] ?? q.status}</span>
              </div>
              <div style={{ fontSize: 12, color: "#c8bda0", margin: "4px 0" }}>{q.description}</div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: 12 }}>奖励 {GOLD}{q.rewardGold}</span>
                {q.status === "offered" && (
                  <button data-testid={`quest-accept-${q.id}`} onClick={() => void handleAccept(q.id)} style={{ padding: "4px 10px", borderRadius: 6, background: "#4a6b33", color: "#fff", border: "none", cursor: "pointer" }}>接取</button>
                )}
                {q.status === "accepted" && (
                  <button data-testid={`quest-complete-${q.id}`} onClick={() => void handleComplete(q.id)} style={{ padding: "4px 10px", borderRadius: 6, background: "#6b5a33", color: "#fff", border: "none", cursor: "pointer" }}>交付</button>
                )}
                {q.status === "completed" && <span style={{ fontSize: 12, color: "#a8d8a0" }}>✓ 已完成</span>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
