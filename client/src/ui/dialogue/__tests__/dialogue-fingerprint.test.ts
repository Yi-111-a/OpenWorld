import { describe, it, expect } from "vitest";
import { computeFingerprint, DedupeCache } from "../dialogue-fingerprint";

describe("computeFingerprint", () => {
  it("uses conversationId when present (stable)", () => {
    const a = computeFingerprint({ source: "dialogue_event", conversationId: "c1" });
    const b = computeFingerprint({ source: "player_dialogue_result", conversationId: "c1" });
    expect(a).toBe("cid:c1");
    expect(b).toBe("cid:c1"); // same conversation, different source → one id
  });

  it("derives a stable fingerprint without a conversationId", () => {
    const base = { source: "dialogue_event", initiatorId: "a", targetId: "b", gameDay: 1, gameTick: 5, firstTurnText: "Hello" };
    expect(computeFingerprint(base)).toBe(computeFingerprint({ ...base }));
  });

  it("different tick / target do not collide", () => {
    const base = { source: "dialogue_event", initiatorId: "a", targetId: "b", gameDay: 1, gameTick: 5, firstTurnText: "Hi" };
    expect(computeFingerprint(base)).not.toBe(computeFingerprint({ ...base, gameTick: 6 }));
    expect(computeFingerprint(base)).not.toBe(computeFingerprint({ ...base, targetId: "c" }));
  });
});

describe("DedupeCache", () => {
  it("reports first-seen then duplicate", () => {
    const c = new DedupeCache();
    expect(c.seenBefore("fp1", 1000)).toBe(false);
    expect(c.seenBefore("fp1", 1100)).toBe(true);
  });

  it("expires entries after the TTL", () => {
    const c = new DedupeCache(50, 10_000);
    expect(c.seenBefore("fp1", 0)).toBe(false);
    expect(c.has("fp1", 5_000)).toBe(true);
    expect(c.has("fp1", 20_000)).toBe(false); // expired
    expect(c.seenBefore("fp1", 20_001)).toBe(false); // treated as new
  });

  it("evicts beyond the cap", () => {
    const c = new DedupeCache(3, 1_000_000);
    for (let i = 0; i < 10; i++) c.seenBefore("fp" + i, 1000 + i);
    expect(c.size).toBeLessThanOrEqual(3);
  });

  it("clear empties the cache", () => {
    const c = new DedupeCache();
    c.seenBefore("x", 1);
    c.clear();
    expect(c.size).toBe(0);
  });
});
