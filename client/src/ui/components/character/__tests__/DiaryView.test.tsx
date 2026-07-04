import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { DiaryView } from "../DiaryView";
import type { NpcDiary } from "../../../../types/api";

// WX-UX-REQ-004（WX-UX-AC-004a/b/c）/ WX-UX-TEST-004 —— 日记面板：
// 默认加载当前游戏日、按日翻页、边界禁用、失败占位。loader 注入，不走网络。

function makeDiary(day: number): NpcDiary {
  return {
    characterId: "npc_1",
    characterName: "老周",
    day,
    mood: "心情平静",
    counts: { actionsStarted: 0, actionsCompleted: 0, conversations: 0, importantMemories: 0 },
    sections: [
      { id: "schedule", title: "作息", lines: [`第${day}天的作息`] },
      { id: "dialogue", title: "对话", lines: ["今天没和谁说上话。"] },
      { id: "memories", title: "记着的事", lines: ["没什么特别值得记住的。"] },
      { id: "mood", title: "心情", lines: ["合上日记的时候，我心情平静。"] },
    ],
    text: `第${day}天 · 老周的日记\n\n【作息】\n第${day}天的作息`,
  };
}

function setup(currentDay = 2) {
  const loadDiary = vi.fn((_id: string, day: number) => Promise.resolve(makeDiary(day)));
  const loadCurrentDay = vi.fn(() => Promise.resolve(currentDay));
  const utils = render(
    <DiaryView charId="npc_1" loadDiary={loadDiary} loadCurrentDay={loadCurrentDay} />,
  );
  return { loadDiary, loadCurrentDay, ...utils };
}

describe("DiaryView", () => {
  it("默认请求当前游戏日（day=2）并渲染其文本；后一天在最大日禁用", async () => {
    const { loadDiary } = setup(2);
    await waitFor(() =>
      expect(screen.getByTestId("diary-text")).toHaveTextContent("第2天 · 老周的日记"),
    );
    expect(loadDiary).toHaveBeenLastCalledWith("npc_1", 2);
    expect(screen.getByTestId("diary-next")).toBeDisabled();
    expect(screen.getByTestId("diary-prev")).not.toBeDisabled();
  });

  it("点「前一天」以 day=1 重新请求并渲染；day=1 时前一天禁用", async () => {
    const { loadDiary } = setup(2);
    await waitFor(() => expect(screen.getByTestId("diary-text")).toBeInTheDocument());

    fireEvent.click(screen.getByTestId("diary-prev"));
    await waitFor(() =>
      expect(screen.getByTestId("diary-text")).toHaveTextContent("第1天 · 老周的日记"),
    );
    expect(loadDiary).toHaveBeenLastCalledWith("npc_1", 1);
    expect(screen.getByTestId("diary-prev")).toBeDisabled();

    // 再翻回后一天
    fireEvent.click(screen.getByTestId("diary-next"));
    await waitFor(() =>
      expect(screen.getByTestId("diary-text")).toHaveTextContent("第2天 · 老周的日记"),
    );
  });

  it("加载失败渲染错误占位（不白屏）", async () => {
    render(
      <DiaryView
        charId="npc_1"
        loadDiary={() => Promise.reject(new Error("boom"))}
        loadCurrentDay={() => Promise.resolve(1)}
      />,
    );
    await waitFor(() => expect(screen.getByTestId("diary-error")).toBeInTheDocument());
  });

  it("取当前日失败也渲染错误占位", async () => {
    render(
      <DiaryView
        charId="npc_1"
        loadDiary={vi.fn()}
        loadCurrentDay={() => Promise.reject(new Error("boom"))}
      />,
    );
    await waitFor(() => expect(screen.getByTestId("diary-error")).toBeInTheDocument());
  });

  // WX-UX-REQ-010（WX-UX-AC-010d）/ WX-UX-TEST-010 —— DiaryView 挂载于人物详情面板
  // 「日记」tab，宿主背景默认是羊皮纸浅色底（PixelPanel variant="paper"），正文/
  // 日期/翻页按钮文字须为深色系（相对亮度 < 0.35，disabled 态放宽到 < 0.55）。
  it("正文、当前日期文字为深色系（WX-UX-REQ-010）", async () => {
    const { container } = setup(2);
    await waitFor(() => expect(screen.getByTestId("diary-text")).toBeInTheDocument());

    const relLum = (hex: string) => {
      const clean = hex.replace("#", "");
      const r = parseInt(clean.slice(0, 2), 16) / 255;
      const g = parseInt(clean.slice(2, 4), 16) / 255;
      const b = parseInt(clean.slice(4, 6), 16) / 255;
      const f = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const isDark = (color: string, threshold = 0.35) => {
      const m = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      const hex = m
        ? `#${[m[1], m[2], m[3]].map((v) => Number(v).toString(16).padStart(2, "0")).join("")}`
        : color;
      return relLum(hex) < threshold;
    };

    expect(isDark(getComputedStyle(screen.getByTestId("diary-text")).color)).toBe(true);
    expect(isDark(getComputedStyle(screen.getByTestId("diary-day")).color)).toBe(true);
    expect(isDark(getComputedStyle(screen.getByTestId("diary-prev")).color, 0.55)).toBe(true);
    expect(isDark(getComputedStyle(screen.getByTestId("diary-next")).color, 0.55)).toBe(true);
    expect(container).toBeTruthy();
  });
});
