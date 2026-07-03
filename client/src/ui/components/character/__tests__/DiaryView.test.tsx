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
});
