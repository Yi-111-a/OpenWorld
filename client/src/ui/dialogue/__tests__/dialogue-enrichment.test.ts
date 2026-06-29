import { describe, it, expect } from "vitest";
import {
  buildShopDialogueOptions,
  mergeEnrichedOptions,
  questSliceSignature,
  resolveDialogueNpcId,
} from "../dialogue-enrichment";
import type { DialogueOption } from "../dialogue-types";

describe("resolveDialogueNpcId", () => {
  it("returns the non-controlled participant (the NPC)", () => {
    expect(resolveDialogueNpcId({ initiatorId: "player", targetId: "npc1" }, "player")).toBe("npc1");
  });
  it("works when the player is the target", () => {
    expect(resolveDialogueNpcId({ initiatorId: "npc1", targetId: "player" }, "player")).toBe("npc1");
  });
  it("is null when both participants are the controlled character", () => {
    expect(resolveDialogueNpcId({ initiatorId: "player", targetId: "player" }, "player")).toBeNull();
  });
  it("is null when there is no other participant", () => {
    expect(resolveDialogueNpcId({ initiatorId: null, targetId: null }, "player")).toBeNull();
  });
});

describe("buildShopDialogueOptions", () => {
  const t = (k: string) => k;
  it("emits a real open_shop option targeting the npc + a leave option", () => {
    const opts = buildShopDialogueOptions("npc1", t, true);
    expect(opts.map((o) => o.id)).toEqual(["open_shop", "leave"]);
    expect(opts[0].action).toEqual({ type: "open_shop", npcId: "npc1" });
    expect(opts[0].enabled).toBe(true);
    expect(opts[1].action).toEqual({ type: "close" });
  });
  it("disables the shop option when shopping is not allowed", () => {
    const opts = buildShopDialogueOptions("npc1", t, false);
    expect(opts[0].enabled).toBe(false);
    expect(opts[1].enabled).toBe(true); // leave always available
  });
});

describe("mergeEnrichedOptions", () => {
  const t = (k: string) => k;
  const shop: DialogueOption[] = [
    { id: "open_shop", label: "open_shop", enabled: true, action: { type: "open_shop", npcId: "n" } },
    { id: "leave", label: "leave", enabled: true, action: { type: "close" } },
  ];
  const quest: DialogueOption[] = [
    {
      id: "accept_quest_q1",
      label: "accept",
      enabled: true,
      action: { type: "accept_quest", questId: "q1" },
    },
    { id: "leave", label: "leave", enabled: true, action: { type: "close" } },
  ];

  it("returns [] when both sides are empty (lets ordinary continue/close apply)", () => {
    expect(mergeEnrichedOptions([], [], t)).toEqual([]);
  });

  it("emits shop first, quests second, single trailing leave", () => {
    const merged = mergeEnrichedOptions(shop, quest, t);
    expect(merged.map((o) => o.id)).toEqual(["open_shop", "accept_quest_q1", "leave"]);
    expect(merged[merged.length - 1].action).toEqual({ type: "close" });
  });

  it("preserves quest-only enrichment", () => {
    expect(mergeEnrichedOptions([], quest, t).map((o) => o.id)).toEqual([
      "accept_quest_q1",
      "leave",
    ]);
  });

  it("preserves shop-only enrichment", () => {
    expect(mergeEnrichedOptions(shop, [], t).map((o) => o.id)).toEqual([
      "open_shop",
      "leave",
    ]);
  });
});

describe("questSliceSignature", () => {
  it("is stable regardless of input order", () => {
    expect(questSliceSignature(["q2", "q1"], ["q3"])).toBe(
      questSliceSignature(["q1", "q2"], ["q3"]),
    );
  });
  it("differs when offered vs accepted changes", () => {
    const a = questSliceSignature(["q1"], []);
    const b = questSliceSignature([], ["q1"]);
    expect(a).not.toBe(b);
  });
});
