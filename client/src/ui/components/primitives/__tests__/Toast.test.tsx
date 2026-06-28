import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { ToastViewport, useToast } from "../Toast";

function Trigger({ onReady }: { onReady: (api: ReturnType<typeof useToast>) => void }) {
  const api = useToast();
  onReady(api);
  return null;
}

function renderWithToasts() {
  let api!: ReturnType<typeof useToast>;
  render(
    <ToastViewport>
      <Trigger onReady={(a) => (api = a)} />
    </ToastViewport>,
  );
  return () => api;
}

describe("Toast / ToastViewport", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("auto-dismisses after its duration", () => {
    const getApi = renderWithToasts();
    act(() => getApi().toast({ variant: "info", title: "Saved" }));
    expect(screen.getByText("Saved")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(4001));
    expect(screen.queryByText("Saved")).not.toBeInTheDocument();
  });

  it("can be dismissed manually", () => {
    const getApi = renderWithToasts();
    act(() => getApi().toast({ variant: "info", title: "Closable" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByText("Closable")).not.toBeInTheDocument();
  });

  it("merges duplicate messages with a count", () => {
    const getApi = renderWithToasts();
    act(() => {
      getApi().toast({ variant: "info", title: "Repeat" });
      getApi().toast({ variant: "info", title: "Repeat" });
    });
    expect(screen.getAllByText("Repeat")).toHaveLength(1);
    expect(screen.getByText("×2")).toBeInTheDocument();
  });
});
