import { describe, it, expect } from "vitest";
import { resolveDialogueNpcId, buildShopDialogueOptions } from "../dialogue-enrichment";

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
