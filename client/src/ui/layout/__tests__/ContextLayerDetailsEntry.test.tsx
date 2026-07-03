import { describe, it, expect, vi, afterEach } from "vitest";
import { useEffect } from "react";
import type { ReactNode } from "react";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { CharacterInfo } from "../../../types/api";
import { EventBusProvider } from "../../hooks/useEventBus";
import { ControlledCharacterProvider } from "../../hooks/useControlledCharacter";
import { EventsProvider } from "../../hooks/useUnreadEvents";
import { InteractionUiProvider, useInteractionUiActions } from "../../state/InteractionUiProvider";
import { ContextLayer } from "../ContextLayer";

// WX-UX-REQ-004（入口）/ WX-UX-TEST-004 —— 选中角色后出现「详情」入口，
// 点击 dispatch openCharacterProfile → 打开 CharacterProfileAdapter 模态
// （内含 CharacterDetail：历史/记忆/日记标签页）。

const CHARS: CharacterInfo[] = [
  { id: "npc", name: "Bramble", role: "vendor", nickname: "", location: "sq", emotion: "happy", currentAction: null },
];

vi.mock("../../services/api-client", () => ({
  apiClient: {
    getCharacters: async () => CHARS,
    getCharacterDetail: async (id: string) => ({
      profile: { id, name: "Bramble", role: "vendor" },
      state: { location: "sq", currentAction: null, emotionValence: 0, emotionArousal: 0, curiosity: 0 },
      emotionLabel: "happy",
    }),
    getLocations: async () => [],
    getEvents: async () => [],
    getMemories: async () => [],
    getNpcDiary: async () => ({
      characterId: "npc",
      characterName: "Bramble",
      day: 1,
      mood: "心情平静",
      counts: { actionsStarted: 0, actionsCompleted: 0, conversations: 0, importantMemories: 0 },
      sections: [],
      text: "第1天 · Bramble的日记",
    }),
    getWorldTime: async () => ({ day: 1, tick: 0, timeString: "08:00", period: "清晨" }),
  },
}));

class FakeBus {
  private m = new Map<string, Set<(...a: unknown[]) => void>>();
  on(e: string, f: (...a: unknown[]) => void) {
    if (!this.m.has(e)) this.m.set(e, new Set());
    this.m.get(e)!.add(f);
    return this;
  }
  off(e: string, f: (...a: unknown[]) => void) {
    this.m.get(e)?.delete(f);
    return this;
  }
  emit(e: string, ...a: unknown[]) {
    this.m.get(e)?.forEach((f) => f(...a));
    return true;
  }
}

function Seeder({ id }: { id: string }) {
  const { selectCharacter } = useInteractionUiActions();
  useEffect(() => {
    selectCharacter(id);
  }, [id, selectCharacter]);
  return null;
}

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const bus = new FakeBus();
  const wrap = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <EventBusProvider eventBus={bus as never}>
        <ControlledCharacterProvider>
          <EventsProvider events={[]}>
            <InteractionUiProvider>{children}</InteractionUiProvider>
          </EventsProvider>
        </ControlledCharacterProvider>
      </EventBusProvider>
    </QueryClientProvider>
  );
  return render(
    <>
      <ContextLayer />
      <Seeder id="npc" />
    </>,
    { wrapper: wrap },
  );
}

afterEach(() => {
  delete (window as unknown as { __WX_SCENE__?: unknown }).__WX_SCENE__;
});

describe("ContextLayer 详情入口（日记的打开路径）", () => {
  it("选中角色后渲染「详情」按钮，点击打开人物档案模态（含日记标签页）", async () => {
    (window as unknown as { __WX_SCENE__?: unknown }).__WX_SCENE__ = {
      getCharacters: () => [{ id: "npc", name: "Bramble", worldX: 10, worldY: 10 }],
    };
    setup();

    const details = await screen.findByTestId("selection-details");
    fireEvent.click(details);

    // 模态打开：CharacterDetail 加载出角色名 + 日记标签按钮存在。
    await waitFor(() => expect(screen.getByText("Bramble")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: /日记|Diary/ })).toBeInTheDocument();
  });
});
