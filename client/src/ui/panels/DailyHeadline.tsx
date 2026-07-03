import { useEffect, useRef, useState } from "react";
import { apiClient } from "../services/api-client";
import type { SimulationEvent } from "../../types/api";
import type { TransitionPhase } from "./SceneTransition";

/**
 * WX-UX-REQ-008 — 今日头条弹报：日切时从既有 GET /api/events/highlights（dramScore 排序）
 * 取「刚结束那一天」最有戏的 1 条，以报纸风卡片叠加在日切幕布（SceneTransition）上展示。
 * 无 highlights → 不渲染任何内容；点击卡片 → 立即关闭；随幕布 hidden 一起消失（自动兜底）。
 * 只读展示层：不写任何状态、不新增服务端代码。
 */

export interface HeadlineEventInput {
  gameDay: number;
  type?: string;
  actorId?: string;
  targetId?: string;
  data?: {
    actionName?: string;
    participants?: unknown[];
    turns?: unknown[];
  };
}

const HEADLINE_SNIPPET_LEN = 24;

/** 纯函数：把一条 highlight 事件拼成一句报纸风头条（WX-UX-AC-008a）。 */
export function formatHeadline(
  event: HeadlineEventInput,
  nameOf: (id: string) => string | undefined,
): string {
  const resolve = (id: string | undefined): string => (id ? nameOf(id) ?? id : "有人");
  const prefix = `第 ${event.gameDay} 天头条：`;

  const participants = Array.isArray(event.data?.participants)
    ? (event.data.participants as unknown[]).filter(
        (id): id is string => typeof id === "string" && id.length > 0,
      )
    : [];

  // 双人对话类事件 → 「A和B聊了起来」，能取到首句就带上。
  if (event.type === "dialogue" && participants.length === 2) {
    const [a, b] = participants.map((id) => resolve(id));
    let snippet = "";
    const turns = event.data?.turns;
    if (Array.isArray(turns)) {
      for (const turn of turns) {
        const content = (turn as { content?: unknown })?.content;
        if (typeof content === "string" && content.length > 0) {
          snippet =
            content.length > HEADLINE_SNIPPET_LEN
              ? `${content.slice(0, HEADLINE_SNIPPET_LEN)}…`
              : content;
          break;
        }
      }
    }
    return snippet.length > 0
      ? `${prefix}${a}和${b}聊了起来：「${snippet}」`
      : `${prefix}${a}和${b}聊了起来`;
  }

  const actor = resolve(event.actorId);
  const actionName = event.data?.actionName;
  if (typeof actionName === "string" && actionName.length > 0) {
    return `${prefix}${actor}${actionName}`;
  }
  if (event.type === "combat_attack" && event.targetId) {
    return `${prefix}${actor}对${resolve(event.targetId)}动了手`;
  }
  return `${prefix}${actor}有了新动静`;
}

export interface DailyHeadlineProps {
  /** 日切幕布相位（App.tsx 既有状态机）。 */
  phase: TransitionPhase;
  /** 当前（新的一天）游戏日；头条讲的是 day-1（刚结束的那天）。 */
  day: number;
  /** 依赖注入（测试用）：按日拉事件；缺省走 apiClient.getEvents({fromDay, toDay})。 */
  loadDayEvents?: (day: number) => Promise<SimulationEvent[]>;
  /** 角色 id → 显示名；缺省不解析（显示原始 id）。 */
  nameOf?: (id: string) => string | undefined;
}

/**
 * 头条门槛：dramScore >= 3（离线确定性对话 complete 的基础分即 3，见
 * server/src/content/drama-scorer.ts；在线戏剧性事件按标签加分自然排到更前）。
 * /api/events/highlights 端点按时间序返回，长跑世界里当日事件会被 limit 截走，
 * 故这里改用按日范围查询（/api/events?fromDay=&toDay=）+ 客户端取当日最高分。
 */
const HEADLINE_MIN_SCORE = 3;

export function DailyHeadline({ phase, day, loadDayEvents, nameOf }: DailyHeadlineProps) {
  const [headline, setHeadline] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  // 同一日切周期只请求一次（WX-UX-AC-008d）：记录已请求过头条的“新一天”值。
  const fetchedForDayRef = useRef<number | null>(null);

  useEffect(() => {
    if (phase !== "starting") {
      if (phase === "hidden") {
        // 幕布收场 → 头条一起收场，重置给下一个日切。
        setHeadline(null);
        setDismissed(false);
      }
      return;
    }
    if (day < 2) return; // 第 1 天开场没有“昨天”。
    if (fetchedForDayRef.current === day) return;
    fetchedForDayRef.current = day;

    const previousDay = day - 1;
    const load =
      loadDayEvents ?? ((d: number) => apiClient.getEvents({ fromDay: d, toDay: d }));
    let cancelled = false;
    load(previousDay)
      .then((events) => {
        if (cancelled) return;
        // 当日最有戏一条：dramScore 降序 → gameTick 升序（同分取更早的）→ id 字典序（确定性决胜）。
        const candidates = events
          .filter((e) => e.gameDay === previousDay && (e.dramScore ?? 0) >= HEADLINE_MIN_SCORE)
          .sort((a, b) => {
            const scoreDiff = (b.dramScore ?? 0) - (a.dramScore ?? 0);
            if (scoreDiff !== 0) return scoreDiff;
            if (a.gameTick !== b.gameTick) return a.gameTick - b.gameTick;
            return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
          });
        if (candidates.length === 0) return; // 无 highlights → 不显示（WX-UX-AC-008b）。
        setHeadline(formatHeadline(candidates[0] as HeadlineEventInput, nameOf ?? (() => undefined)));
      })
      .catch((err) => {
        if (!cancelled) console.warn("[DailyHeadline] failed to load highlights:", err);
      });
    return () => {
      cancelled = true;
    };
  }, [phase, day, loadDayEvents, nameOf]);

  if (!headline || dismissed || phase === "hidden" || phase === "ending") return null;

  return (
    <div
      data-testid="daily-headline"
      onClick={() => setDismissed(true)}
      style={{
        position: "fixed",
        left: "50%",
        bottom: "18%",
        transform: "translateX(-50%)",
        zIndex: 10000, // 叠加在日切幕布（9999）上。
        maxWidth: "min(78vw, 560px)",
        padding: "14px 22px",
        cursor: "pointer",
        pointerEvents: "auto",
        background: "linear-gradient(180deg, #f4ecd8, #e8dcc0)",
        border: "2px solid #4b3d2a",
        borderRadius: 4,
        boxShadow: "0 10px 34px rgba(0,0,0,0.45), inset 0 0 0 1px rgba(255,255,255,0.4)",
        color: "#2d2417",
        fontFamily: "'PingFang SC', 'Microsoft YaHei', 'Noto Sans SC', serif",
        opacity: phase === "fade-out" ? 0 : 1,
        transition: "opacity 1.5s ease-in-out",
      }}
    >
      <div
        style={{
          fontSize: 11,
          letterSpacing: 6,
          textAlign: "center",
          borderBottom: "1px solid rgba(75,61,42,0.45)",
          paddingBottom: 4,
          marginBottom: 8,
          fontWeight: 700,
        }}
      >
        小 镇 日 报
      </div>
      <div style={{ fontSize: 15, fontWeight: 700, lineHeight: 1.6, textAlign: "center" }}>
        {headline}
      </div>
      <div style={{ fontSize: 10, opacity: 0.55, textAlign: "center", marginTop: 6 }}>
        （点击关闭）
      </div>
    </div>
  );
}
