import { describe, it, expect, vi } from "vitest";
import { buildDialogueActionExecutor, type DialogueActionDeps } from "../DialogueActionAdapter";

function deps(over: Partial<DialogueActionDeps> = {}): DialogueActionDeps {
  return {
    openShopRedesigned: vi.fn(),
    openShopLegacy: vi.fn(),
    useRedesignedShop: true,
    notifyUnsupported: vi.fn(),
    ...over,
  };
}

describe("buildDialogueActionExecutor", () => {
  it("continue resolves ok without closing", async () => {
    const exec = buildDialogueActionExecutor(deps());
    expect(await exec({ type: "continue" })).toEqual({ ok: true });
  });

  it("close requests session close", async () => {
    const exec = buildDialogueActionExecutor(deps());
    expect(await exec({ type: "close" })).toEqual({ ok: true, closeSession: true });
  });

  it("open_shop enters the redesigned shop mode and closes the dialogue", async () => {
    const openShopRedesigned = vi.fn();
    const openShopLegacy = vi.fn();
    const exec = buildDialogueActionExecutor(deps({ openShopRedesigned, openShopLegacy }));
    const res = await exec({ type: "open_shop", npcId: "npc9" });
    expect(openShopRedesigned).toHaveBeenCalledWith("npc9");
    expect(openShopLegacy).not.toHaveBeenCalled();
    expect(res).toEqual({ ok: true, closeSession: true });
  });

  it("open_shop falls back to the legacy panel when the flag is off", async () => {
    const openShopRedesigned = vi.fn();
    const openShopLegacy = vi.fn();
    const exec = buildDialogueActionExecutor(
      deps({ openShopRedesigned, openShopLegacy, useRedesignedShop: false }),
    );
    await exec({ type: "open_shop", npcId: "npc9" });
    expect(openShopLegacy).toHaveBeenCalledWith("npc9");
    expect(openShopRedesigned).not.toHaveBeenCalled();
  });

  it("unsupported actions notify and do NOT fake success or close", async () => {
    const notifyUnsupported = vi.fn();
    const exec = buildDialogueActionExecutor(deps({ notifyUnsupported }));
    for (const action of [
      { type: "accept_quest", questId: "q" } as const,
      { type: "complete_quest", questId: "q" } as const,
      { type: "attack", targetId: "t" } as const,
      { type: "custom", actionId: "x" } as const,
    ]) {
      const res = await exec(action);
      expect(res.ok).toBe(false);
      expect(res.closeSession).toBeFalsy();
    }
    expect(notifyUnsupported).toHaveBeenCalledTimes(4);
  });

  it("show_quest_offer is a read-only ok (no close)", async () => {
    const exec = buildDialogueActionExecutor(deps());
    expect(await exec({ type: "show_quest_offer", questId: "q" })).toEqual({ ok: true });
  });
});
