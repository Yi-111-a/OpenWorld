import { describe, it, expect, vi } from "vitest";
import { buildContextOptions, isActionSupported } from "../dialogue-actions";
import type { DialogueSession } from "../dialogue-types";

const t = (k: string) => k;

function session(kind: DialogueSession["kind"], context?: DialogueSession["context"]): DialogueSession {
  return {
    id: "c1", kind, source: "dialogue_event", initiatorId: "a", targetId: "b",
    participants: [], turns: [], currentTurnIndex: 0, status: "active", options: [],
    startedAt: 0, fingerprint: "cid:c1", allTurnsReceived: true, context,
  };
}

describe("buildContextOptions", () => {
  it("merchant_intro with a real vendor → shop + leave", () => {
    const opts = buildContextOptions(session("merchant_intro", { vendorId: "npc1" }), t, { canOpenShop: true, canAcceptQuest: false });
    expect(opts.map((o) => o.id)).toEqual(["open_shop", "leave"]);
    expect(opts[0].action).toEqual({ type: "open_shop", npcId: "npc1" });
    expect(opts[0].enabled).toBe(true);
  });

  it("quest_offer with a real quest → accept (disabled until Phase 6) + decline", () => {
    const opts = buildContextOptions(session("quest_offer", { questId: "q1" }), t, { canOpenShop: false, canAcceptQuest: false });
    expect(opts.map((o) => o.id)).toEqual(["accept_quest", "decline"]);
    expect(opts[0].enabled).toBe(false); // accept unsupported in Phase 4
    expect(opts[1].action).toEqual({ type: "close" });
  });

  it("ordinary player dialogue → no synthetic options", () => {
    expect(buildContextOptions(session("player_active"), t, { canOpenShop: true, canAcceptQuest: true })).toEqual([]);
  });

  it("merchant with no vendor id → no options (never fabricated)", () => {
    expect(buildContextOptions(session("merchant_intro"), t, { canOpenShop: true, canAcceptQuest: true })).toEqual([]);
  });
});

describe("isActionSupported", () => {
  const caps = { canOpenShop: true, canAcceptQuest: false };
  it("continue/close always supported", () => {
    expect(isActionSupported({ type: "continue" }, caps)).toBe(true);
    expect(isActionSupported({ type: "close" }, caps)).toBe(true);
  });
  it("open_shop gated by capability", () => {
    expect(isActionSupported({ type: "open_shop", npcId: "n" }, caps)).toBe(true);
    expect(isActionSupported({ type: "open_shop", npcId: "n" }, { ...caps, canOpenShop: false })).toBe(false);
  });
  it("accept/complete quest gated; attack/custom never", () => {
    expect(isActionSupported({ type: "accept_quest", questId: "q" }, caps)).toBe(false);
    expect(isActionSupported({ type: "attack", targetId: "x" }, caps)).toBe(false);
    expect(isActionSupported({ type: "custom", actionId: "x" }, caps)).toBe(false);
  });
});
