import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactNode } from "react";
import { act, render, screen, waitFor, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { CharacterInfo, SimulationEvent } from "../../../types/api";
import { EventBusProvider } from "../../hooks/useEventBus";
import { ControlledCharacterProvider } from "../../hooks/useControlledCharacter";
import { InteractionUiProvider, useInteractionUiState } from "../../state/InteractionUiProvider";
import { InteractionPauseProvider } from "../../state/InteractionPauseProvider";
import { DialogueSessionProvider, useDialogueSession } from "../DialogueSessionProvider";

const CHARS: CharacterInfo[] = [
  { id: "a", name: "Alice", role: "knight", nickname: "", location: "sq", emotion: "neutral", currentAction: null },
  { id: "b", name: "Bob", role: "vendor", nickname: "", location: "sq", emotion: "neutral", currentAction: null },
  { id: "c", name: "Cara", role: "monk", nickname: "", location: "sq", emotion: "neutral", currentAction: null },
];
const getCharacters = vi.fn(async () => CHARS);
vi.mock("../../services/api-client", () => ({ apiClient: { getCharacters: () => getCharacters() } }));

class FakeBus {
  private m = new Map<string, Set<(...a: unknown[]) => void>>();
  on(e: string, f: (...a: unknown[]) => void) { (this.m.get(e) ?? this.m.set(e, new Set()).get(e)!).add(f); return this; }
  off(e: string, f: (...a: unknown[]) => void) { this.m.get(e)?.delete(f); return this; }
  emit(e: string, ...a: unknown[]) { this.m.get(e)?.forEach((f) => f(...a)); return true; }
}

function dlg(opts: { cid?: string; phase?: "turn" | "complete"; turns?: { speaker: string; content: string }[]; participants?: string[]; tags?: string[]; gameTick?: number; turnIndexStart?: number }): SimulationEvent {
  return {
    id: "ev_" + Math.random(), type: "dialogue", gameDay: 1, gameTick: opts.gameTick ?? 3,
    actorId: (opts.participants ?? ["a", "b"])[0], targetId: (opts.participants ?? ["a", "b"])[1], createdAt: "t",
    data: { conversationId: opts.cid ?? "c1", phase: opts.phase ?? "turn", turns: opts.turns ?? [{ speaker: "a", content: "Hi" }], turnIndexStart: opts.turnIndexStart ?? 0, isFinal: opts.phase === "complete", participants: opts.participants ?? ["a", "b"] },
    ...(opts.tags ? { tags: opts.tags } : {}),
  } as unknown as SimulationEvent;
}

function Harness() {
  const { session, advance, say, end } = useDialogueSession();
  const { mode } = useInteractionUiState();
  return (
    <div>
      <div data-testid="sid">{session?.id ?? "none"}</div>
      <div data-testid="kind">{session?.kind ?? "none"}</div>
      <div data-testid="turns">{session?.turns.length ?? 0}</div>
      <div data-testid="status">{session?.status ?? "none"}</div>
      <div data-testid="allrx">{String(session?.allTurnsReceived ?? false)}</div>
      <div data-testid="mode">{mode}</div>
      <button data-testid="adv" onClick={advance}>adv</button>
      <button data-testid="say" onClick={() => say("你好啊")}>say</button>
      <button data-testid="end" onClick={() => end()}>end</button>
    </div>
  );
}

function setup(bus: FakeBus, controlled: string | null = null) {
  (window as unknown as { __WX_CONTROL__?: unknown }).__WX_CONTROL__ = controlled ? { id: controlled } : null;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const wrap = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <EventBusProvider eventBus={bus as never}>
        <ControlledCharacterProvider>
          <InteractionUiProvider>
            <InteractionPauseProvider>
              <DialogueSessionProvider>{children}</DialogueSessionProvider>
            </InteractionPauseProvider>
          </InteractionUiProvider>
        </ControlledCharacterProvider>
      </EventBusProvider>
    </QueryClientProvider>
  );
  return render(<Harness />, { wrapper: wrap });
}

beforeEach(() => getCharacters.mockClear());

describe("DialogueSessionProvider", () => {
  it("opens ONE player_active session from turn+complete and enters dialogue mode", async () => {
    const bus = new FakeBus();
    setup(bus);
    await waitFor(() => expect(getCharacters).toHaveBeenCalled());

    act(() => bus.emit("request_player_dialogue", { initiatorId: "a", targetId: "b" }));
    act(() => bus.emit("dialogue", dlg({ phase: "turn", tags: ["player_initiated"], turns: [{ speaker: "a", content: "Hi" }] })));
    act(() => bus.emit("dialogue", dlg({ phase: "complete", tags: ["player_initiated"], turns: [{ speaker: "a", content: "Hi" }, { speaker: "b", content: "Yo" }] })));
    act(() => bus.emit("player_dialogue_result", { ok: true, targetId: "b" }));

    expect(screen.getByTestId("sid").textContent).toBe("c1");
    expect(screen.getByTestId("kind").textContent).toBe("player_active");
    expect(screen.getByTestId("turns").textContent).toBe("2");
    expect(screen.getByTestId("allrx").textContent).toBe("true");
    expect(screen.getByTestId("mode").textContent).toBe("legacy_dialogue");
  });

  it("emits dialogue_active to freeze/resume the world on open + close", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
      const bus = new FakeBus();
      const freeze: boolean[] = [];
      bus.on("dialogue_active", (v) => freeze.push(v as boolean));
      setup(bus);
      act(() => bus.emit("dialogue", dlg({ phase: "complete", tags: ["player_initiated"], turns: [{ speaker: "a", content: "Hi" }] })));
      expect(freeze).toEqual([true]); // world frozen on open
      // advance to last turn → completing → finalize.
      act(() => fireEvent.click(screen.getByTestId("adv")));
      act(() => vi.advanceTimersByTime(300));
      expect(freeze).toEqual([true, false]); // world resumed on close
    } finally {
      vi.useRealTimers();
    }
  });

  it("freezes the world + opens a pending box the instant F is requested (before any line)", async () => {
    const bus = new FakeBus();
    const freeze: boolean[] = [];
    bus.on("dialogue_active", (v) => freeze.push(v as boolean));
    setup(bus, "a");
    act(() => bus.emit("request_player_dialogue", { initiatorId: "a", targetId: "b" }));
    // World frozen immediately + box shown in the "opening" state — no dialogue
    // event has arrived yet, so nearby NPCs stop the moment the player interacts.
    expect(freeze).toEqual([true]);
    expect(screen.getByTestId("status").textContent).toBe("opening");
    expect(screen.getByTestId("mode").textContent).toBe("legacy_dialogue");
    expect(screen.getByTestId("turns").textContent).toBe("0");
  });

  it("a real line replaces the pending box without resuming the world", async () => {
    const bus = new FakeBus();
    const freeze: boolean[] = [];
    bus.on("dialogue_active", (v) => freeze.push(v as boolean));
    setup(bus, "a");
    act(() => bus.emit("request_player_dialogue", { initiatorId: "a", targetId: "b" }));
    act(() => bus.emit("dialogue", dlg({ phase: "complete", tags: ["player_initiated"], turns: [{ speaker: "b", content: "Yo" }] })));
    expect(screen.getByTestId("sid").textContent).toBe("c1");
    expect(screen.getByTestId("turns").textContent).toBe("1");
    expect(freeze).toEqual([true]); // still frozen — never resumed mid-handoff
  });

  it("a failed interaction closes the pending box and resumes the world", async () => {
    const bus = new FakeBus();
    const freeze: boolean[] = [];
    bus.on("dialogue_active", (v) => freeze.push(v as boolean));
    setup(bus, "a");
    act(() => bus.emit("request_player_dialogue", { initiatorId: "a", targetId: "b" }));
    expect(freeze).toEqual([true]);
    act(() => bus.emit("player_dialogue_result", { ok: false, targetId: "b" }));
    expect(screen.getByTestId("sid").textContent).toBe("none");
    expect(freeze).toEqual([true, false]);
  });

  it("ignores ambient NPC dialogue (no session, no mode change)", async () => {
    const bus = new FakeBus();
    setup(bus);
    await waitFor(() => expect(getCharacters).toHaveBeenCalled());
    act(() => bus.emit("dialogue", dlg({ participants: ["b", "c"] }))); // no tag, no pending
    expect(screen.getByTestId("sid").textContent).toBe("none");
    expect(screen.getByTestId("mode").textContent).toBe("exploring");
  });

  it("a duplicate event does not create a second session", async () => {
    const bus = new FakeBus();
    setup(bus);
    await waitFor(() => expect(getCharacters).toHaveBeenCalled());
    const complete = dlg({ phase: "complete", tags: ["player_initiated"], turns: [{ speaker: "a", content: "Hi" }] });
    act(() => bus.emit("dialogue", complete));
    act(() => bus.emit("dialogue", complete)); // exact duplicate
    expect(screen.getByTestId("turns").textContent).toBe("1");
    expect(screen.getByTestId("sid").textContent).toBe("c1");
  });

  it("auto-finalizes after the last turn and exits dialogue mode (no manual Esc)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
      const bus = new FakeBus();
      setup(bus);
      // characters query may be pending under fake timers; drive directly.
      act(() => bus.emit("dialogue", dlg({ phase: "complete", tags: ["player_initiated"], turns: [{ speaker: "a", content: "Hi" }, { speaker: "b", content: "Yo" }] })));
      expect(screen.getByTestId("mode").textContent).toBe("legacy_dialogue");
      act(() => fireEvent.click(screen.getByTestId("adv"))); // 0→1
      act(() => fireEvent.click(screen.getByTestId("adv"))); // last → completing
      expect(screen.getByTestId("status").textContent).toBe("completing");
      act(() => vi.advanceTimersByTime(300));
      expect(screen.getByTestId("sid").textContent).toBe("none");
      expect(screen.getByTestId("mode").textContent).toBe("exploring");
    } finally {
      vi.useRealTimers();
    }
  });

  it("map_changed interrupts an active session", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
      const bus = new FakeBus();
      setup(bus);
      act(() => bus.emit("dialogue", dlg({ phase: "complete", tags: ["player_initiated"] })));
      expect(screen.getByTestId("sid").textContent).toBe("c1");
      act(() => bus.emit("map_changed", { mapId: "m2" }));
      act(() => vi.advanceTimersByTime(300));
      expect(screen.getByTestId("sid").textContent).toBe("none");
    } finally {
      vi.useRealTimers();
    }
  });
});

// WX-MOVE-REQ-007 / WX-MOVE-TEST-008 — 自由多轮对话：交互会话不自动收尾 + say/end 总线 + 解冻。
function open(bus: FakeBus) {
  setup(bus, "a");
  act(() => bus.emit("request_player_dialogue", { initiatorId: "a", targetId: "b" }));
  // 目标 NPC 先开口（单轮，非 final）。
  act(() =>
    bus.emit("dialogue", dlg({ phase: "turn", tags: ["player_initiated"], turns: [{ speaker: "b", content: "客官里边请" }] })),
  );
}

describe("DialogueSessionProvider — 自由多轮聊天（WX-MOVE-REQ-007）", () => {
  it("start 成功后交互会话保持开启（不自动收尾），推进末轮仍不收尾", () => {
    const bus = new FakeBus();
    const freeze: boolean[] = [];
    bus.on("dialogue_active", (v) => freeze.push(v as boolean));
    open(bus);
    act(() => bus.emit("player_dialogue_result", { ok: true, targetId: "b", conversationId: "c1" }));

    expect(screen.getByTestId("sid").textContent).toBe("c1");
    expect(screen.getByTestId("status").textContent).toBe("active");
    expect(screen.getByTestId("allrx").textContent).toBe("false");
    expect(freeze).toEqual([true]); // 仍冻结，未被 ok 结果收尾

    // 推进到（仅有的）末轮也不 finalize —— 等玩家输入。
    act(() => fireEvent.click(screen.getByTestId("adv")));
    expect(screen.getByTestId("sid").textContent).toBe("c1");
    expect(freeze).toEqual([true]);
  });

  it("say() 发 player_dialogue_say（带会话 id + 发起者 + 原文）", () => {
    const bus = new FakeBus();
    const said: unknown[] = [];
    bus.on("player_dialogue_say", (p) => said.push(p));
    open(bus);
    act(() => fireEvent.click(screen.getByTestId("say")));
    expect(said).toEqual([{ conversationId: "c1", characterId: "a", message: "你好啊" }]);
  });

  it("NPC 回话轮（同会话）流式追加到现有会话", () => {
    const bus = new FakeBus();
    open(bus);
    expect(screen.getByTestId("turns").textContent).toBe("1");
    // say 往返返回 [玩家轮, NPC 轮]，turnIndexStart=1。
    act(() =>
      bus.emit(
        "dialogue",
        dlg({ phase: "turn", tags: ["player_initiated"], turnIndexStart: 1, turns: [{ speaker: "a", content: "你好啊" }, { speaker: "b", content: "你也好" }] }),
      ),
    );
    expect(screen.getByTestId("turns").textContent).toBe("3");
    expect(screen.getByTestId("status").textContent).toBe("active"); // 依旧开启
  });

  it("end() 发 player_dialogue_end 并立即收尾解冻；player_dialogue_closed 幂等安全网", () => {
    const bus = new FakeBus();
    const freeze: boolean[] = [];
    const ended: unknown[] = [];
    bus.on("dialogue_active", (v) => freeze.push(v as boolean));
    bus.on("player_dialogue_end", (p) => ended.push(p));
    open(bus);
    expect(freeze).toEqual([true]);

    act(() => fireEvent.click(screen.getByTestId("end")));
    // 服务端收尾（写记忆 + 删会话）+ 本地立即收尾解冻，不依赖往返。
    expect(ended).toEqual([{ conversationId: "c1" }]);
    expect(screen.getByTestId("sid").textContent).toBe("none");
    expect(freeze).toEqual([true, false]);

    // 服务端确认到来：会话已收尾 → 幂等无副作用。
    act(() => bus.emit("player_dialogue_closed", { conversationId: "c1" }));
    expect(freeze).toEqual([true, false]);
  });

  it("say 失败 dialogue_expired → 优雅关闭并解冻", () => {
    const bus = new FakeBus();
    const freeze: boolean[] = [];
    bus.on("dialogue_active", (v) => freeze.push(v as boolean));
    open(bus);
    expect(freeze).toEqual([true]);
    act(() => bus.emit("player_dialogue_result", { ok: false, code: "dialogue_expired", conversationId: "c1" }));
    expect(screen.getByTestId("sid").textContent).toBe("none");
    expect(freeze).toEqual([true, false]);
  });
});
