import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { DailyHeadline, formatHeadline } from "../DailyHeadline";
import type { SimulationEvent } from "../../../types/api";

// WX-UX-REQ-008（WX-UX-AC-008a~d）/ WX-UX-TEST-008 —— 今日头条弹报。

const NAMES: Record<string, string> = { npc_1: "阿海", npc_2: "小蕾", npc_3: "老周" };
const nameOf = (id: string) => NAMES[id];

function highlightEvent(partial: Partial<SimulationEvent> & { id: string }): SimulationEvent {
  return {
    type: "dialogue",
    gameDay: 2,
    gameTick: 10,
    data: {},
    dramScore: 8,
    createdAt: "",
    ...partial,
  } as SimulationEvent;
}

describe("formatHeadline（纯函数，WX-UX-AC-008a）", () => {
  it("双人对话事件 → 「A和B聊了起来：「首句…」」", () => {
    const line = formatHeadline(
      {
        gameDay: 3,
        type: "dialogue",
        data: {
          participants: ["npc_1", "npc_2"],
          turns: [{ speaker: "npc_1", content: "今晚河边见，我有话想说。" }],
        },
      },
      nameOf,
    );
    expect(line).toBe("第 3 天头条：阿海和小蕾聊了起来：「今晚河边见，我有话想说。」");
  });

  it("对话首句超长 → 截断加省略号", () => {
    const long = "这句话特别长，长到肯定要超过二十四个字符的截断阈值才行啊";
    const line = formatHeadline(
      {
        gameDay: 3,
        type: "dialogue",
        data: { participants: ["npc_1", "npc_2"], turns: [{ content: long }] },
      },
      nameOf,
    );
    expect(line).toContain("…");
    expect(line).toContain("阿海和小蕾聊了起来");
  });

  it("非对话事件（含 actionName）→ 「{actor}{动作}」", () => {
    const line = formatHeadline(
      { gameDay: 2, type: "action_start", actorId: "npc_3", data: { actionName: "把酒馆开到了后半夜" } },
      nameOf,
    );
    expect(line).toBe("第 2 天头条：老周把酒馆开到了后半夜");
  });

  it("combat_attack → 「A对B动了手」", () => {
    const line = formatHeadline(
      { gameDay: 2, type: "combat_attack", actorId: "npc_1", targetId: "npc_3", data: {} },
      nameOf,
    );
    expect(line).toBe("第 2 天头条：阿海对老周动了手");
  });

  it("角色名缺失 → 退回原始 id；actor 全缺 → 「有人」", () => {
    const line = formatHeadline(
      { gameDay: 2, type: "action_start", actorId: "npc_99", data: { actionName: "干了件事" } },
      nameOf,
    );
    expect(line).toBe("第 2 天头条：npc_99干了件事");
    const anonymous = formatHeadline({ gameDay: 2, type: "movement", data: {} }, nameOf);
    expect(anonymous).toBe("第 2 天头条：有人有了新动静");
  });
});

describe("DailyHeadline 组件（WX-UX-AC-008b/c/d）", () => {
  it("phase=starting 时请求一次并渲染刚结束那天（day-1）里 dramScore 最高的头条", async () => {
    const load = vi.fn().mockResolvedValue([
      highlightEvent({
        id: "h-low",
        gameDay: 1,
        dramScore: 3,
        type: "action_start",
        actorId: "npc_3",
        data: { actionName: "扫了一天地" },
      }),
      highlightEvent({
        id: "h-top",
        gameDay: 1,
        dramScore: 8,
        data: { participants: ["npc_1", "npc_2"], turns: [{ content: "走，河边聊聊。" }] },
      }),
    ]);
    render(<DailyHeadline phase="starting" day={2} loadDayEvents={load} nameOf={nameOf} />);

    await waitFor(() => {
      expect(screen.getByTestId("daily-headline")).toBeInTheDocument();
    });
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith(1); // 请求的是刚结束那天。
    expect(screen.getByTestId("daily-headline").textContent).toContain(
      "第 1 天头条：阿海和小蕾聊了起来",
    );
  });

  it("无 highlights（空数组 / 无达标事件）→ 不渲染任何 DOM 节点", async () => {
    const load = vi.fn().mockResolvedValue([]);
    const { container } = render(
      <DailyHeadline phase="starting" day={2} loadDayEvents={load} nameOf={nameOf} />,
    );
    await waitFor(() => expect(load).toHaveBeenCalled());
    expect(container.querySelector('[data-testid="daily-headline"]')).toBeNull();

    // 有事件但 dramScore 都低于门槛（3）→ 同样不渲染。
    const loadLowScore = vi
      .fn()
      .mockResolvedValue([highlightEvent({ id: "h2", gameDay: 1, dramScore: 1 })]);
    const { container: c2 } = render(
      <DailyHeadline phase="starting" day={2} loadDayEvents={loadLowScore} nameOf={nameOf} />,
    );
    await waitFor(() => expect(loadLowScore).toHaveBeenCalled());
    expect(c2.querySelector('[data-testid="daily-headline"]')).toBeNull();
  });

  it("点击头条 → 关闭（不再渲染）", async () => {
    const load = vi.fn().mockResolvedValue([highlightEvent({ id: "h1", gameDay: 1, actorId: "npc_3", type: "action_start", data: { actionName: "喝多了" } })]);
    render(<DailyHeadline phase="starting" day={2} loadDayEvents={load} nameOf={nameOf} />);
    const card = await screen.findByTestId("daily-headline");
    fireEvent.click(card);
    expect(screen.queryByTestId("daily-headline")).toBeNull();
  });

  it("同一日切周期内 phase 反复变化 → 只请求一次（WX-UX-AC-008d）", async () => {
    const load = vi.fn().mockResolvedValue([highlightEvent({ id: "h1", gameDay: 1 })]);
    const { rerender } = render(
      <DailyHeadline phase="starting" day={2} loadDayEvents={load} nameOf={nameOf} />,
    );
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    rerender(<DailyHeadline phase="fade-out" day={2} loadDayEvents={load} nameOf={nameOf} />);
    rerender(<DailyHeadline phase="starting" day={2} loadDayEvents={load} nameOf={nameOf} />);
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
  });

  it("第 1 天开场（没有昨天）→ 不请求、不渲染", () => {
    const load = vi.fn();
    const { container } = render(
      <DailyHeadline phase="starting" day={1} loadDayEvents={load} nameOf={nameOf} />,
    );
    expect(load).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="daily-headline"]')).toBeNull();
  });

  it("phase=hidden → 头条收场（下一个日切可再次显示新一天的头条）", async () => {
    const load = vi.fn((d: number) =>
      Promise.resolve([highlightEvent({ id: `h${d}`, gameDay: d })]),
    );
    const { rerender } = render(
      <DailyHeadline phase="starting" day={2} loadDayEvents={load} nameOf={nameOf} />,
    );
    await screen.findByTestId("daily-headline");
    rerender(<DailyHeadline phase="hidden" day={2} loadDayEvents={load} nameOf={nameOf} />);
    expect(screen.queryByTestId("daily-headline")).toBeNull();
    // 下一个游戏日的日切 → 重新请求并显示 day=3 的昨日（gameDay 2）头条。
    rerender(<DailyHeadline phase="starting" day={3} loadDayEvents={load} nameOf={nameOf} />);
    await screen.findByTestId("daily-headline");
    expect(load).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("daily-headline").textContent).toContain("第 2 天头条");
  });
});
