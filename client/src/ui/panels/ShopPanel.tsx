import { useCallback, useEffect, useState } from "react";
import type Phaser from "phaser";
import { apiClient } from "../services/api-client";
import type { VendorInfo, InventoryInfo } from "../../types/api";

// WX-ECON-REQ-006 — 商店 / 背包面板。
// 接管某角色后点击另一个有商铺的 NPC → 拉取其货架，可购买；同时显示买家钱包(🪙)与背包，可向该 NPC 出售。
// 钱包/库存的权威变化全在服务端命令（/api/buy、/api/sell）落库，本面板只读+触发命令。

interface ShopPanelProps {
  eventBus: Phaser.Events.EventEmitter;
  selectedCharId: string | null;
  onClose: () => void;
}

const GOLD = "🪙";

function readControlledId(): string | null {
  const c = (window as unknown as { __WX_CONTROL__?: { id: string } | null }).__WX_CONTROL__;
  return c?.id ?? null;
}

export function ShopPanel({ eventBus, selectedCharId, onClose }: ShopPanelProps) {
  const [buyerId, setBuyerId] = useState<string | null>(readControlledId());
  const [vendor, setVendor] = useState<VendorInfo | null>(null);
  const [inventory, setInventory] = useState<InventoryInfo | null>(null);
  const [status, setStatus] = useState<string>("");
  const [loading, setLoading] = useState(false);

  // 跟踪被控买家 id。
  useEffect(() => {
    const onChanged = (payload: { characterId: string | null }) => setBuyerId(payload.characterId);
    eventBus.on("control_changed", onChanged);
    return () => {
      eventBus.off("control_changed", onChanged);
    };
  }, [eventBus]);

  const refresh = useCallback(async () => {
    if (!selectedCharId || !buyerId || selectedCharId === buyerId) {
      setVendor(null);
      setInventory(null);
      return;
    }
    setLoading(true);
    try {
      const v = await apiClient.getVendor(selectedCharId, buyerId);
      setVendor(v);
      const inv = await apiClient.getInventory(buyerId);
      setInventory(inv);
      setStatus("");
    } catch {
      // 该 NPC 无商铺（404）→ 不显示面板。
      setVendor(null);
      setInventory(null);
    } finally {
      setLoading(false);
    }
  }, [selectedCharId, buyerId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleBuy = useCallback(
    async (goodId: string) => {
      if (!vendor || !buyerId) return;
      const r = await apiClient.buy(buyerId, vendor.npcId, goodId, 1);
      if (r.ok) {
        if (r.vendor) setVendor(r.vendor);
        const inv = await apiClient.getInventory(buyerId);
        setInventory(inv);
        setStatus(`购入成功，余 ${GOLD}${r.goldAfter ?? "?"}`);
      } else {
        setStatus(`买不成：${r.error ?? r.code ?? "未知"}`);
      }
    },
    [vendor, buyerId],
  );

  const handleSell = useCallback(
    async (name: string, kind: string) => {
      if (!vendor || !buyerId) return;
      const r = await apiClient.sell(buyerId, vendor.npcId, name, kind, 1);
      if (r.ok) {
        const v = await apiClient.getVendor(vendor.npcId, buyerId);
        setVendor(v);
        const inv = await apiClient.getInventory(buyerId);
        setInventory(inv);
        setStatus(`售出成功，余 ${GOLD}${r.goldAfter ?? "?"}`);
      } else {
        setStatus(`卖不成：${r.error ?? r.code ?? "未知"}`);
      }
    },
    [vendor, buyerId],
  );

  const handleUse = useCallback(
    async (name: string, kind: string) => {
      if (!buyerId) return;
      const r = await apiClient.useItem(buyerId, name, kind);
      if (r.ok) {
        const inv = await apiClient.getInventory(buyerId);
        setInventory(inv);
        eventBus.emit("needs_refresh"); // 让 NeedsHud 立即刷新状态条。
        setStatus(`用了${name}（❤️${r.needs?.hp ?? "?"} ⚡${r.needs?.stamina ?? "?"}）`);
      } else {
        setStatus(`用不了：${r.error ?? r.code ?? "未知"}`);
      }
    },
    [buyerId, eventBus],
  );

  if (!vendor) return null;

  const gold = vendor.buyerGold ?? inventory?.gold ?? 0;

  return (
    <div style={wrapStyle} data-testid="shop-panel">
      <div style={headerStyle}>
        <span data-testid="shop-occupation" style={{ fontWeight: 700 }}>
          🏪 {vendor.occupation || "商铺"}
        </span>
        <span data-testid="shop-gold" style={{ color: "#ffe066" }}>
          {GOLD} {gold}
        </span>
        <button type="button" style={closeBtnStyle} data-testid="shop-close" onClick={onClose}>
          ✕
        </button>
      </div>

      {vendor.reputation && (
        <div style={reputationStyle(vendor.reputation.tier)} data-testid="shop-reputation">
          <span>对你的态度：</span>
          <span style={{ fontWeight: 700 }} data-testid="shop-reputation-tier">
            {vendor.reputation.label}
          </span>
          <span style={{ opacity: 0.8 }} data-testid="shop-reputation-score">
            （声望 {vendor.reputation.score}）
          </span>
        </div>
      )}

      <div style={sectionTitleStyle}>货架</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {vendor.goods.length === 0 && <div style={{ opacity: 0.7 }}>（已售罄）</div>}
        {vendor.goods.map((g) => {
          const price = g.effectiveUnitPrice ?? g.unitPrice;
          const base = g.basePrice ?? g.unitPrice;
          const discounted = price < base;
          const surcharged = price > base;
          const disabled = g.qty < 1 || gold < price;
          return (
            <div key={g.goodId} style={rowStyle}>
              <span>
                {g.name}{" "}
                {discounted && (
                  <span style={{ color: "#9aa6b2", textDecoration: "line-through", marginRight: 4 }} data-testid={`base-${g.goodId}`}>
                    {GOLD}{base}
                  </span>
                )}
                <span style={{ color: surcharged ? "#ff9a8b" : "#ffe066" }} data-testid={`price-${g.goodId}`}>
                  {GOLD}{price}
                </span>
                <span style={{ opacity: 0.7 }}> ×{g.qty}</span>
              </span>
              <button
                type="button"
                style={{ ...buyBtnStyle, opacity: disabled ? 0.4 : 1, cursor: disabled ? "not-allowed" : "pointer" }}
                data-testid={`buy-${g.goodId}`}
                disabled={disabled}
                onClick={() => void handleBuy(g.goodId)}
              >
                买
              </button>
            </div>
          );
        })}
      </div>

      <div style={sectionTitleStyle}>我的背包</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }} data-testid="inventory-list">
        {(!inventory || inventory.items.length === 0) && <div style={{ opacity: 0.7 }}>（空）</div>}
        {inventory?.items.map((it) => (
          <div key={it.id} style={rowStyle}>
            <span>
              {it.name} <span style={{ opacity: 0.7 }}>×{it.qty}</span>
            </span>
            <span style={{ display: "flex", gap: 6 }}>
              {it.kind === "consumable" && (
                <button
                  type="button"
                  style={useBtnStyle}
                  data-testid={`use-${it.name}`}
                  onClick={() => void handleUse(it.name, it.kind)}
                >
                  用
                </button>
              )}
              <button
                type="button"
                style={sellBtnStyle}
                data-testid={`sell-${it.name}`}
                onClick={() => void handleSell(it.name, it.kind)}
              >
                卖 {GOLD}3
              </button>
            </span>
          </div>
        ))}
      </div>

      {status && (
        <div style={statusStyle} data-testid="shop-status">
          {status}
        </div>
      )}
      {loading && <div style={{ opacity: 0.6, marginTop: 6 }}>载入中…</div>}
    </div>
  );
}

const wrapStyle: React.CSSProperties = {
  position: "absolute",
  top: "calc(var(--top-ui-offset, 52px) + 16px)",
  left: 16,
  width: 280,
  maxHeight: "70vh",
  overflowY: "auto",
  pointerEvents: "auto",
  zIndex: 45,
  background: "rgba(20, 24, 32, 0.92)",
  color: "#f0f0f0",
  borderRadius: 12,
  padding: 14,
  fontSize: 14,
  fontFamily: "'PingFang SC', 'Microsoft YaHei', sans-serif",
  border: "1px solid rgba(255, 224, 102, 0.45)",
  boxShadow: "0 4px 16px rgba(0,0,0,0.5)",
};

const headerStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  marginBottom: 10,
  paddingBottom: 8,
  borderBottom: "1px solid rgba(255,255,255,0.12)",
};

const sectionTitleStyle: React.CSSProperties = {
  marginTop: 12,
  marginBottom: 6,
  fontSize: 13,
  color: "#9fb4c8",
  letterSpacing: 1,
};

const rowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  background: "rgba(255,255,255,0.05)",
  borderRadius: 8,
  padding: "6px 10px",
};

const buyBtnStyle: React.CSSProperties = {
  background: "#ffe066",
  color: "#1a1d24",
  border: "none",
  borderRadius: 7,
  padding: "5px 14px",
  fontWeight: 700,
};

const sellBtnStyle: React.CSSProperties = {
  background: "transparent",
  color: "#ffe066",
  border: "1px solid rgba(255,224,102,0.6)",
  borderRadius: 7,
  padding: "5px 10px",
  fontWeight: 600,
  cursor: "pointer",
};

const useBtnStyle: React.CSSProperties = {
  background: "#7ee081",
  color: "#10331a",
  border: "none",
  borderRadius: 7,
  padding: "5px 12px",
  fontWeight: 700,
  cursor: "pointer",
};

const closeBtnStyle: React.CSSProperties = {
  background: "transparent",
  color: "#cbd5e1",
  border: "none",
  fontSize: 16,
  cursor: "pointer",
  lineHeight: 1,
};

const statusStyle: React.CSSProperties = {
  marginTop: 10,
  padding: "6px 10px",
  borderRadius: 8,
  background: "rgba(255,224,102,0.12)",
  color: "#ffe9a8",
  fontSize: 13,
};

// Phase 8（WX-REP-REQ-006）：声望层级条，颜色随态度变化（友好绿/中立灰/戒备红）。
function reputationStyle(tier: "friendly" | "neutral" | "wary"): React.CSSProperties {
  const color =
    tier === "friendly" ? "#7ee081" : tier === "wary" ? "#ff8f7a" : "#9fb4c8";
  return {
    display: "flex",
    alignItems: "center",
    gap: 6,
    marginBottom: 8,
    padding: "5px 10px",
    borderRadius: 8,
    fontSize: 13,
    background: "rgba(255,255,255,0.05)",
    border: `1px solid ${color}55`,
    color,
  };
}
