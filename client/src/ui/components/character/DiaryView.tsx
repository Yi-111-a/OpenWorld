import { useEffect, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { apiClient } from "../../services/api-client";
import type { NpcDiary } from "../../../types/api";

/**
 * WX-UX-REQ-004 — NPC 日记视图（人物详情面板「日记」标签页）。
 * 数据来自只读确定性端点 GET /api/diary/:characterId?day=N（WX-UX-REQ-003）。
 * 按游戏日翻页：范围 [1, 当前游戏日]，越界按钮禁用。
 * loader 可注入（组件测试不走网络）；缺省走 apiClient。
 */
export interface DiaryViewProps {
  charId: string;
  loadDiary?: (charId: string, day: number) => Promise<NpcDiary>;
  loadCurrentDay?: () => Promise<number>;
}

export function DiaryView({
  charId,
  loadDiary = (id, day) => apiClient.getNpcDiary(id, day),
  loadCurrentDay = () => apiClient.getWorldTime().then((t) => t.day),
}: DiaryViewProps) {
  const { t } = useTranslation();
  const [maxDay, setMaxDay] = useState<number | null>(null);
  const [day, setDay] = useState<number | null>(null);
  const [diary, setDiary] = useState<NpcDiary | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setMaxDay(null);
    setDay(null);
    setDiary(null);
    setError(false);
    setLoading(true);
    loadCurrentDay()
      .then((currentDay) => {
        if (cancelled) return;
        const clamped = Math.max(1, Math.floor(currentDay));
        setMaxDay(clamped);
        setDay(clamped);
      })
      .catch((err) => {
        console.warn("[DiaryView] Failed to load current day:", err);
        if (!cancelled) {
          setError(true);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
    // charId 变化重置到当前日。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [charId]);

  useEffect(() => {
    if (day === null) return;
    let cancelled = false;
    setLoading(true);
    setError(false);
    loadDiary(charId, day)
      .then((result) => {
        if (!cancelled) {
          setDiary(result);
          setLoading(false);
        }
      })
      .catch((err) => {
        console.warn("[DiaryView] Failed to load diary:", err);
        if (!cancelled) {
          setError(true);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [charId, day]);

  const canPrev = day !== null && day > 1;
  const canNext = day !== null && maxDay !== null && day < maxDay;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={pagerStyle}>
        <button
          type="button"
          style={pagerBtnStyle(canPrev)}
          data-testid="diary-prev"
          disabled={!canPrev}
          aria-label={t("diary.prevDay")}
          onClick={() => setDay((d) => (d !== null && d > 1 ? d - 1 : d))}
        >
          ◀ {t("diary.prevDay")}
        </button>
        <span data-testid="diary-day" style={{ color: "#ddd", fontWeight: 600 }}>
          {day !== null ? t("time.day", { day }) : "…"}
        </span>
        <button
          type="button"
          style={pagerBtnStyle(canNext)}
          data-testid="diary-next"
          disabled={!canNext}
          aria-label={t("diary.nextDay")}
          onClick={() =>
            setDay((d) => (d !== null && maxDay !== null && d < maxDay ? d + 1 : d))
          }
        >
          {t("diary.nextDay")} ▶
        </button>
      </div>

      {loading && (
        <div style={placeholderStyle}>{t("diary.loading")}</div>
      )}
      {!loading && error && (
        <div data-testid="diary-error" style={{ ...placeholderStyle, color: "#ffb0b0" }}>
          {t("diary.loadFailed")}
        </div>
      )}
      {!loading && !error && diary && (
        <div style={diaryTextStyle} data-testid="diary-text">
          {diary.text}
        </div>
      )}
    </div>
  );
}

const pagerStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
};

function pagerBtnStyle(enabled: boolean): CSSProperties {
  return {
    background: enabled ? "rgba(255,255,255,0.1)" : "rgba(255,255,255,0.04)",
    border: "1px solid rgba(255,255,255,0.15)",
    color: enabled ? "#e0e0e0" : "#666",
    borderRadius: 4,
    padding: "2px 8px",
    cursor: enabled ? "pointer" : "default",
    fontSize: 11,
  };
}

const placeholderStyle: CSSProperties = {
  color: "#888",
  padding: 12,
  textAlign: "center",
  fontSize: 11,
};

const diaryTextStyle: CSSProperties = {
  whiteSpace: "pre-wrap",
  lineHeight: 1.7,
  fontSize: 12,
  color: "#ddd",
  background: "rgba(255,255,255,0.04)",
  border: "1px solid rgba(255,255,255,0.08)",
  borderRadius: 6,
  padding: "10px 12px",
};
