import { describe, it, expect } from "vitest";
import {
  evaluateInteractionDistance,
  findNearestInteractable,
  INTERACTION_RADIUS_PX,
} from "../interaction-distance";

describe("evaluateInteractionDistance", () => {
  const ctrl = { mapId: "m1", x: 0, y: 0 };

  it("ok + nearby when on the same map within radius", () => {
    const r = evaluateInteractionDistance({
      controlledId: "a",
      targetId: "b",
      controlled: ctrl,
      target: { mapId: "m1", x: 50, y: 0 },
      multiMap: true,
    });
    expect(r.reason).toBe("ok");
    expect(r.isNearby).toBe(true);
    expect(r.canAttemptInteraction).toBe(true);
    expect(r.distance).toBe(50);
  });

  it("too_far when same map but outside radius", () => {
    const r = evaluateInteractionDistance({
      controlledId: "a",
      targetId: "b",
      controlled: ctrl,
      target: { mapId: "m1", x: 500, y: 0 },
      multiMap: true,
    });
    expect(r.reason).toBe("too_far");
    expect(r.canAttemptInteraction).toBe(false);
  });

  it("treats the exact radius boundary as nearby (<=)", () => {
    const r = evaluateInteractionDistance({
      controlledId: "a",
      targetId: "b",
      controlled: ctrl,
      target: { mapId: "m1", x: INTERACTION_RADIUS_PX, y: 0 },
      multiMap: true,
    });
    expect(r.isNearby).toBe(true);
  });

  it("different_map when map ids differ (multi-map)", () => {
    const r = evaluateInteractionDistance({
      controlledId: "a",
      targetId: "b",
      controlled: ctrl,
      target: { mapId: "m2", x: 10, y: 0 },
      multiMap: true,
    });
    expect(r.reason).toBe("different_map");
  });

  it("ignores map ids in a single-map world", () => {
    const r = evaluateInteractionDistance({
      controlledId: "a",
      targetId: "b",
      controlled: { x: 0, y: 0 },
      target: { x: 10, y: 0 },
      multiMap: false,
    });
    expect(r.sameMap).toBe(true);
    expect(r.reason).toBe("ok");
  });

  it("same_character when ids match", () => {
    const r = evaluateInteractionDistance({
      controlledId: "a",
      targetId: "a",
      controlled: ctrl,
      target: ctrl,
    });
    expect(r.reason).toBe("same_character");
  });

  it("missing_position when a position is absent", () => {
    const r = evaluateInteractionDistance({
      controlledId: "a",
      targetId: "b",
      controlled: ctrl,
      target: { mapId: "m1", x: null, y: 0 },
      multiMap: true,
    });
    expect(r.reason).toBe("missing_position");
  });

  it("no_controlled_character / no_target guards", () => {
    expect(
      evaluateInteractionDistance({ controlledId: null, targetId: "b", controlled: null, target: ctrl }).reason,
    ).toBe("no_controlled_character");
    expect(
      evaluateInteractionDistance({ controlledId: "a", targetId: null, controlled: ctrl, target: null }).reason,
    ).toBe("no_target");
  });
});

describe("findNearestInteractable", () => {
  const ctrl = { mapId: "m1", x: 0, y: 0 };
  const cands = [
    { id: "self", mapId: "m1", x: 0, y: 0 },
    { id: "near", mapId: "m1", x: 30, y: 0 },
    { id: "nearer", mapId: "m1", x: 10, y: 0 },
    { id: "far", mapId: "m1", x: 9999, y: 0 },
    { id: "otherMap", mapId: "m2", x: 5, y: 0 },
  ];

  it("returns the nearest same-map candidate within radius (not self)", () => {
    expect(findNearestInteractable("self", ctrl, cands, { multiMap: true })).toBe("nearer");
  });

  it("skips candidates on a different map", () => {
    const onlyOther = [{ id: "otherMap", mapId: "m2", x: 1, y: 0 }];
    expect(findNearestInteractable("self", ctrl, onlyOther, { multiMap: true })).toBeNull();
  });

  it("returns null when nothing is in range", () => {
    expect(
      findNearestInteractable("self", ctrl, [{ id: "far", mapId: "m1", x: 9999, y: 0 }], { multiMap: true }),
    ).toBeNull();
  });
});
