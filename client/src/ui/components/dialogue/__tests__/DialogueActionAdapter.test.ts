import { describe, it, expect, vi } from "vitest";
import { buildDialogueActionExecutor } from "../DialogueActionAdapter";

describe("buildDialogueActionExecutor", () => {
  it("continue resolves ok without closing", async () => {
    const exec = buildDialogueActionExecutor({ openShop: vi.fn() }, vi.fn());
    expect(await exec({ type: "continue" })).toEqual({ ok: true });
  });

  it("close requests session close", async () => {
    const exec = buildDialogueActionExecutor({ openShop: vi.fn() }, vi.fn());
    expect(await exec({ type: "close" })).toEqual({ ok: true, closeSession: true });
  });

  it("open_shop bridges to the legacy shop and closes the dialogue", async () => {
    const openShop = vi.fn();
    const exec = buildDialogueActionExecutor({ openShop }, vi.fn());
    const res = await exec({ type: "open_shop", npcId: "npc9" });
    expect(openShop).toHaveBeenCalledWith("npc9");
    expect(res).toEqual({ ok: true, closeSession: true });
  });

  it("unsupported actions notify and do NOT fake success or close", async () => {
    const notify = vi.fn();
    const exec = buildDialogueActionExecutor({ openShop: vi.fn() }, notify);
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
    expect(notify).toHaveBeenCalledTimes(4);
  });

  it("show_quest_offer is a read-only ok (no close)", async () => {
    const exec = buildDialogueActionExecutor({ openShop: vi.fn() }, vi.fn());
    expect(await exec({ type: "show_quest_offer", questId: "q" })).toEqual({ ok: true });
  });
});
