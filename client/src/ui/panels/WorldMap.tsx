import { useEffect, useState } from "react";
import type Phaser from "phaser";
import { apiClient } from "../services/api-client";
import type { MapSummary } from "../../types/api";

// WX-MAP-REQ-005 — 世界地图面板：列出各图（节点）+ 当前图，点目标图 → 经被控角色快速穿行。
// 单图世界（maps≤1）不渲染。穿行请求经 eventBus("travel_to_map") 交给 WorldScene 处理。

export function WorldMap({
  eventBus,
  openSignal,
}: {
  eventBus: Phaser.Events.EventEmitter;
  // Additive bridge nonce: changing it opens the panel. Undefined → unchanged.
  openSignal?: number;
}) {
  const [maps, setMaps] = useState<MapSummary[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  // Open when the HUD bridge nonce changes (no-op when undefined).
  useEffect(() => {
    if (openSignal !== undefined) setOpen(true);
  }, [openSignal]);

  useEffect(() => {
    let cancelled = false;
    apiClient
      .getMaps()
      .then((info) => {
        if (cancelled || !info.multiMap) return;
        setMaps(info.maps);
        const dbg = (window as unknown as { __WX_MAP__?: { activeMapId?: string | null } }).__WX_MAP__;
        setActive(dbg?.activeMapId ?? info.maps[0]?.id ?? null);
      })
      .catch(() => undefined);
    const onChanged = (p: { mapId: string }) => setActive(p.mapId);
    eventBus.on("map_changed", onChanged);
    return () => {
      cancelled = true;
      eventBus.off("map_changed", onChanged);
    };
  }, [eventBus]);

  if (maps.length <= 1) return null;

  return (
    <div
      data-testid="world-map"
      style={{
        position: "absolute",
        top: "calc(var(--top-ui-offset, 52px) + 12px)",
        left: 12,
        zIndex: 50,
        pointerEvents: "auto",
        display: "flex",
        flexDirection: "column",
        gap: 6,
        alignItems: "flex-start",
      }}
    >
      <button
        type="button"
        data-testid="world-map-toggle"
        onClick={() => setOpen((o) => !o)}
        style={{
          background: "rgba(20,24,32,0.85)",
          color: "#ffe066",
          border: "1px solid rgba(255,224,102,0.5)",
          borderRadius: 8,
          padding: "6px 12px",
          fontSize: 13,
          cursor: "pointer",
        }}
      >
        🗺 世界地图
      </button>
      {open && (
        <div
          style={{
            background: "rgba(20,24,32,0.92)",
            border: "1px solid rgba(255,255,255,0.15)",
            borderRadius: 8,
            padding: 8,
            display: "flex",
            flexDirection: "column",
            gap: 6,
            minWidth: 160,
          }}
        >
          {maps.map((m) => {
            const isActive = m.id === active;
            return (
              <button
                key={m.id}
                type="button"
                data-testid={`world-map-node-${m.id}`}
                disabled={isActive}
                onClick={() => eventBus.emit("travel_to_map", m.id)}
                style={{
                  background: isActive ? "rgba(255,224,102,0.18)" : "rgba(255,255,255,0.06)",
                  color: isActive ? "#ffe066" : "#e0e0e0",
                  border: "1px solid rgba(255,255,255,0.12)",
                  borderRadius: 6,
                  padding: "6px 10px",
                  fontSize: 13,
                  textAlign: "left",
                  cursor: isActive ? "default" : "pointer",
                }}
              >
                {m.name}
                {isActive ? "（当前）" : ""}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
