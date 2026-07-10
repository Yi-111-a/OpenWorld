import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { fireEvent } from "@testing-library/react";

// WX-ADDCHAR-REQ-005（spec/032 §5）—— "上帝之手"面板"添加角色"tab：提交 blurb 创建角色，
// 精灵图 spriteJob==="triggered" 时轮询状态，"skipped" 时不轮询。
// i18n 在单元测试环境未初始化 → t() 原样返回 key（本仓库既有约定，见
// client/src/ui/components/hud/__tests__/TutorialHint.test.tsx 注释），因此断言用 key 字符串。

const addCharacterMock = vi.fn();
const getSpriteStatusMock = vi.fn();
const getCharactersMock = vi.fn(() => Promise.resolve([]));

vi.mock("../../services/api-client", () => ({
  apiClient: {
    getCharacters: (...args: unknown[]) => getCharactersMock(...args),
    addCharacter: (...args: unknown[]) => addCharacterMock(...args),
    getSpriteStatus: (...args: unknown[]) => getSpriteStatusMock(...args),
  },
}));

import { GodPanel } from "../GodPanel";

function openAddCharacterTab() {
  render(<GodPanel onClose={() => {}} />);
  fireEvent.click(screen.getByText("god.tabAddCharacter"));
}

function getBlurbTextarea(): HTMLTextAreaElement {
  return screen.getByPlaceholderText("god.addCharacterPlaceholder") as HTMLTextAreaElement;
}

function getSubmitButton(): HTMLElement {
  return screen.getByText("god.addCharacterSubmit");
}

// Flush pending microtasks (mocked promise resolutions) without touching real/fake timers.
async function flushMicrotasks(times = 4) {
  for (let i = 0; i < times; i++) {
    // eslint-disable-next-line no-await-in-loop
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe("GodPanel — 添加角色 tab（WX-ADDCHAR-REQ-005）", () => {
  beforeEach(() => {
    addCharacterMock.mockReset();
    getSpriteStatusMock.mockReset();
    getCharactersMock.mockClear();
  });

  it("AC-005a：填写 blurb、点提交 → 调用 apiClient.addCharacter 且 body 正确；成功后输入框清空、显示成功 flash", async () => {
    addCharacterMock.mockResolvedValue({
      id: "npc_9",
      name: "老铁",
      role: "铁匠",
      factionId: "faction_a",
      spriteJob: "skipped",
    });

    openAddCharacterTab();
    const textarea = getBlurbTextarea();
    fireEvent.change(textarea, { target: { value: "  一个沉默寡言的铁匠  " } });
    fireEvent.click(getSubmitButton());

    await flushMicrotasks();

    expect(addCharacterMock).toHaveBeenCalledTimes(1);
    expect(addCharacterMock).toHaveBeenCalledWith({ blurb: "一个沉默寡言的铁匠" });

    // 输入框清空。
    expect(getBlurbTextarea().value).toBe("");
    // 成功 flash 渲染（未初始化 i18n 下 t() 返回 key 本身，见文件头注释）。
    expect(screen.getByText("god.addCharacterSuccess")).toBeInTheDocument();
  });

  it("AC-005b：spriteJob==='triggered' → 每 3 秒轮询一次 getSpriteStatus，直到 done（假定时器推进，不真实等待）", async () => {
    vi.useFakeTimers();
    try {
      addCharacterMock.mockResolvedValue({
        id: "npc_10",
        name: "阿桃",
        role: "船工",
        spriteJob: "triggered",
      });
      getSpriteStatusMock
        .mockResolvedValueOnce({ status: "generating" })
        .mockResolvedValueOnce({ status: "done" });

      openAddCharacterTab();
      fireEvent.change(getBlurbTextarea(), { target: { value: "一个船工" } });
      fireEvent.click(getSubmitButton());

      // 提交本身是 mocked、立即 resolve 的 promise；只需推进微任务队列，不涉及计时器。
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(screen.getByText("god.spriteGenerating")).toBeInTheDocument();
      expect(getSpriteStatusMock).not.toHaveBeenCalled();

      // 第一次轮询（3s 后）→ generating，仍显示"生成中"，并安排下一次轮询。
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });
      expect(getSpriteStatusMock).toHaveBeenCalledTimes(1);
      expect(screen.getByText("god.spriteGenerating")).toBeInTheDocument();

      // 第二次轮询（再 3s 后）→ done。
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });
      expect(getSpriteStatusMock).toHaveBeenCalledTimes(2);
      expect(getSpriteStatusMock).toHaveBeenCalledWith("npc_10");
      expect(screen.getByText("god.spriteDone")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("AC-005c：spriteJob==='skipped' → 不调用 getSpriteStatus，直接显示占位提示", async () => {
    addCharacterMock.mockResolvedValue({
      id: "npc_11",
      name: "阿福",
      role: "杂货商",
      spriteJob: "skipped",
    });

    openAddCharacterTab();
    fireEvent.change(getBlurbTextarea(), { target: { value: "一个杂货商" } });
    fireEvent.click(getSubmitButton());

    await flushMicrotasks();

    expect(screen.getByText("god.spriteSkipped")).toBeInTheDocument();
    expect(getSpriteStatusMock).not.toHaveBeenCalled();
  });
});
