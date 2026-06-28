import { describe, it, expect, beforeEach, vi } from "vitest";
import { render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("../../services/api-client", () => ({
  apiClient: {
    getWorldInfo: () => Promise.resolve({ worldName: "Test World" }),
    getWorldTime: () =>
      Promise.resolve({ day: 1, tick: 0, timeString: "08:00", period: "" }),
    getCharacters: () => Promise.resolve([]),
    getLocations: () => Promise.resolve([]),
  },
}));

import { GameUiRoot } from "../GameUiRoot";
import {
  FakeBus,
  noopLegacyActions,
  setControlled,
} from "../../components/hud/__tests__/_helpers";

describe("GameUiRoot layout", () => {
  beforeEach(() => setControlled(null));

  it("renders the pointer-events-none HUD root with interactive controls inside", () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={qc}>
        <GameUiRoot
          eventBus={new FakeBus() as never}
          legacyActions={noopLegacyActions}
          events={[]}
        />
      </QueryClientProvider>,
    );
    const root = container.querySelector(".wx-hud-root");
    expect(root).not.toBeNull();
    // The persistent layer + edge anchors exist (the CSS makes them
    // pointer-events:none; interactive controls inside opt back in).
    expect(container.querySelector('[data-layer="persistent"]')).not.toBeNull();
    expect(container.querySelector(".wx-hud-tl")).not.toBeNull();
    expect(container.querySelector(".wx-hud-tr")).not.toBeNull();
    // At least one real interactive control is rendered (system controls).
    expect(container.querySelectorAll("button").length).toBeGreaterThan(0);
  });
});
