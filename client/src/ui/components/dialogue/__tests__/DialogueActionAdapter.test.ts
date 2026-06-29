import { describe, it, expect, vi } from "vitest";
import { buildDialogueActionExecutor, type DialogueActionDeps } from "../DialogueActionAdapter";
import type { QuestActionResult } from "../../../../types/api";

function deps(over: Partial<DialogueActionDeps> = {}): DialogueActionDeps {
  return {
    openShopRedesigned: vi.fn(),
    openShopLegacy: vi.fn(),
    useRedesignedShop: true,
    notifyUnsupported: vi.fn(),
    acceptQuest: vi.fn(async () => ({ ok: true }) as QuestActionResult),
    completeQuest: vi.fn(async () => ({ ok: true }) as QuestActionResult),
    onAcceptSuccess: vi.fn(),
    onAcceptFailure: vi.fn(),
    onCompleteSuccess: vi.fn(),
    onCompleteFailure: vi.fn(),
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

  it("attack / custom are unsupported — notify, no fake ok, no close", async () => {
    const notifyUnsupported = vi.fn();
    const exec = buildDialogueActionExecutor(deps({ notifyUnsupported }));
    for (const action of [
      { type: "attack", targetId: "t" } as const,
      { type: "custom", actionId: "x" } as const,
    ]) {
      const res = await exec(action);
      expect(res.ok).toBe(false);
      expect(res.closeSession).toBeFalsy();
    }
    expect(notifyUnsupported).toHaveBeenCalledTimes(2);
  });

  it("show_quest_offer is a read-only ok (no close)", async () => {
    const exec = buildDialogueActionExecutor(deps());
    expect(await exec({ type: "show_quest_offer", questId: "q" })).toEqual({ ok: true });
  });

  describe("accept_quest", () => {
    it("calls the real mutation and keeps the dialogue open on success", async () => {
      const acceptQuest = vi.fn(async (): Promise<QuestActionResult> => ({ ok: true, eventId: "e1" }));
      const onAcceptSuccess = vi.fn();
      const exec = buildDialogueActionExecutor(deps({ acceptQuest, onAcceptSuccess }));
      const res = await exec({ type: "accept_quest", questId: "q1" });
      expect(acceptQuest).toHaveBeenCalledWith("q1");
      expect(onAcceptSuccess).toHaveBeenCalledWith("q1", expect.objectContaining({ ok: true }));
      expect(res).toEqual({ ok: true });
      expect(res.closeSession).toBeFalsy();
    });

    it("maps the real server error code to an i18n key and keeps the session", async () => {
      const acceptQuest = vi.fn(async (): Promise<QuestActionResult> => ({
        ok: false,
        code: "low_reputation",
        error: "声望不足",
      }));
      const onAcceptFailure = vi.fn();
      const exec = buildDialogueActionExecutor(deps({ acceptQuest, onAcceptFailure }));
      const res = await exec({ type: "accept_quest", questId: "q1" });
      expect(onAcceptFailure).toHaveBeenCalled();
      expect(res.ok).toBe(false);
      expect(res.errorKey).toBe("ui.quest.errors.lowReputation");
      expect(res.closeSession).toBeFalsy();
    });
  });

  describe("complete_quest", () => {
    it("calls the real mutation and reports success via the callback", async () => {
      const completeQuest = vi.fn(
        async (): Promise<QuestActionResult> => ({
          ok: true,
          eventId: "e2",
          rewardGold: 12,
          gold: 99,
        }),
      );
      const onCompleteSuccess = vi.fn();
      const exec = buildDialogueActionExecutor(deps({ completeQuest, onCompleteSuccess }));
      const res = await exec({ type: "complete_quest", questId: "q2" });
      expect(completeQuest).toHaveBeenCalledWith("q2");
      expect(onCompleteSuccess).toHaveBeenCalledWith(
        "q2",
        expect.objectContaining({ ok: true, rewardGold: 12, gold: 99 }),
      );
      expect(res).toEqual({ ok: true });
    });

    it("maps `condition_unmet` to the missingItems i18n key (server-only authority)", async () => {
      const completeQuest = vi.fn(async (): Promise<QuestActionResult> => ({
        ok: false,
        code: "condition_unmet",
      }));
      const onCompleteFailure = vi.fn();
      const exec = buildDialogueActionExecutor(deps({ completeQuest, onCompleteFailure }));
      const res = await exec({ type: "complete_quest", questId: "q2" });
      expect(onCompleteFailure).toHaveBeenCalled();
      expect(res.errorKey).toBe("ui.quest.errors.missingItems");
      expect(res.closeSession).toBeFalsy();
    });

    it("maps `already_completed` to the alreadyCompleted i18n key", async () => {
      const completeQuest = vi.fn(async (): Promise<QuestActionResult> => ({
        ok: false,
        code: "already_completed",
      }));
      const exec = buildDialogueActionExecutor(deps({ completeQuest }));
      const res = await exec({ type: "complete_quest", questId: "q2" });
      expect(res.errorKey).toBe("ui.quest.errors.alreadyCompleted");
    });
  });
});
