import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useEffect } from "react";
import type { ReactNode } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { CharacterInfo } from "../../../types/api";
import { EventBusProvider } from "../../hooks/useEventBus";
import { ControlledCharacterProvider } from "../../hooks/useControlledCharacter";
import { EventsProvider } from "../../hooks/useUnreadEvents";
import { InteractionUiProvider, useInteractionUiActions } from "../../state/InteractionUiProvider";
import { ContextLayer } from "../ContextLayer";

const CHARS: CharacterInfo[] = [
  { id: "hero", name: "Hero", role: "knight", nickname: "", location: "sq", emotion: "neutral", currentAction: null },
  { id: "npc", name: "Bramble", role: "vendor", nickname: "", location: "sq", emotion: "happy", currentAction: "trading" },
];
const getCharacters = vi.fn(async () => CHARS);
vi.mock("../../services/api-client", () => ({ apiClient: { getCharacters: () => getCharacters() } }));

class FakeBus {
  private m = new Map<string, Set<(...a: unknown[]) => void>>();
  on(e: string, f: (...a: unknown[]) => void) { (this.m.get(e) ?? this.m.set(e, new Set()).get(e)!).add(f); return this; }
  off(e: string, f: (...a: unknown[]) => void) { this.m.get(e)?.delete(f); return this; }
  emit(e: string, ...a: unknown[]) { this.m.get(e)?.forEach((f) => f(...a)); return true; }
}

function setScene(positions: Record<string, { x: number; y: number }>) {
  (window as unknown as { __WX_SCENE__?: unknown }).__WX_SCENE__ = {
    getCharacters: () => Object.entries(positions).map(([id, p]) => ({ id, name: id, worldX: p.x, worldY: p.y })),
  };
  (window as unknown as { __WX_MAP__?: unknown }).__WX_MAP__ = { multiMap: false, activeMapId: "m1" };
}
function setControl(id: string | null, x = 0, y = 0) {
  (window as unknown as { __WX_CONTROL__?: unknown }).__WX_CONTROL__ = id ? { id, x, y } : null;
}

function Seeder({ id }: { id: string }) {
  const { selectCharacter } = useInteractionUiActions();
  useEffect(() => { selectCharacter(id); }, [id, selectCharacter]);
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
  return render(<><ContextLayer /><Seeder id="npc" /></>, { wrapper: wrap });
}

beforeEach(() => getCharacters.mockClear());
afterEach(() => {
  delete (window as unknown as { __WX_SCENE__?: unknown }).__WX_SCENE__;
  delete (window as unknown as { __WX_CONTROL__?: unknown }).__WX_CONTROL__;
  delete (window as unknown as { __WX_MAP__?: unknown }).__WX_MAP__;
});

describe("ContextLayer (minimal selection)", () => {
  it("single-click shows only the marker + name tag, never the large anchor card", async () => {
    setScene({ hero: { x: 0, y: 0 }, npc: { x: 30, y: 0 } });
    setControl(null);
    setup();
    await screen.findByTestId("character-name-tag");
    expect(screen.getByText("Bramble")).toBeInTheDocument();
    expect(screen.getByTestId("character-name-tag")).toBeInTheDocument();
    expect(document.querySelector(".wx-selection-marker")).toBeTruthy();
    // No large card / its fields.
    expect(screen.queryByTestId("character-anchor-card")).not.toBeInTheDocument();
    expect(screen.queryByTestId("anchor-details")).not.toBeInTheDocument();
    expect(screen.queryByText("vendor")).not.toBeInTheDocument(); // role hidden
  });

  it("does NOT show the F prompt when not possessing", async () => {
    setScene({ hero: { x: 0, y: 0 }, npc: { x: 30, y: 0 } });
    setControl(null);
    setup();
    await screen.findByTestId("character-name-tag");
    expect(screen.queryByTestId("interaction-prompt")).not.toBeInTheDocument();
  });

  it("shows the compact [F] prompt only when possessing AND in range", async () => {
    setScene({ hero: { x: 0, y: 0 }, npc: { x: 30, y: 0 } });
    setControl("hero", 0, 0);
    setup();
    await waitFor(() => expect(screen.getByTestId("interaction-prompt")).toBeInTheDocument());
    // Locale-agnostic: the keycap "F" + a non-empty label are present.
    const txt = screen.getByTestId("interaction-prompt").textContent ?? "";
    expect(txt).toContain("F");
    expect(txt.length).toBeGreaterThan(1);
  });

  it("hides the F prompt when possessing but out of range", async () => {
    setScene({ hero: { x: 0, y: 0 }, npc: { x: 9999, y: 0 } });
    setControl("hero", 0, 0);
    setup();
    await screen.findByTestId("character-name-tag");
    // Give the nearby poll a tick; prompt must stay absent.
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId("interaction-prompt")).not.toBeInTheDocument();
  });
});
