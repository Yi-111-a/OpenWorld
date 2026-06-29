import { beforeEach, describe, expect, it } from "vitest";
import {
  MAX_TRACKED,
  autoTrackOnAccept,
  getTrackedFor,
  loadFromStorage,
  pruneAgainst,
  saveToStorage,
  toggleTracked,
  untrack,
  type StorageLike,
  type TrackingState,
} from "../quest-tracking-store";
import type { QuestInfo } from "../../../types/api";

function quest(id: string, status: QuestInfo["status"] = "accepted"): QuestInfo {
  return {
    id,
    giverId: "npc1",
    type: "fetch",
    title: id,
    description: id,
    rewardGold: 0,
    status,
  };
}

class MemoryStorage implements StorageLike {
  private m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

describe("quest tracking pure reducers", () => {
  it("toggle adds an id and respects the cap", () => {
    let state: TrackingState = {};
    state = toggleTracked(state, "p1", "qa").next;
    state = toggleTracked(state, "p1", "qb").next;
    state = toggleTracked(state, "p1", "qc").next;
    expect(getTrackedFor(state, "p1")).toEqual(["qa", "qb", "qc"]);

    const r = toggleTracked(state, "p1", "qd");
    expect(r.reachedLimit).toBe(true);
    expect(getTrackedFor(r.next, "p1")).toEqual(["qa", "qb", "qc"]);
  });

  it("toggle removes an existing id", () => {
    let state: TrackingState = {};
    state = toggleTracked(state, "p1", "qa").next;
    state = toggleTracked(state, "p1", "qb").next;
    state = toggleTracked(state, "p1", "qa").next;
    expect(getTrackedFor(state, "p1")).toEqual(["qb"]);
  });

  it("autoTrackOnAccept is a no-op when the id is already tracked", () => {
    let state: TrackingState = {};
    state = autoTrackOnAccept(state, "p1", "qa").next;
    const r = autoTrackOnAccept(state, "p1", "qa");
    expect(r.next).toBe(state);
    expect(getTrackedFor(r.next, "p1")).toEqual(["qa"]);
  });

  it("autoTrackOnAccept reports reachedLimit instead of silently dropping", () => {
    let state: TrackingState = {};
    for (let i = 0; i < MAX_TRACKED; i++) state = autoTrackOnAccept(state, "p1", `q${i}`).next;
    const r = autoTrackOnAccept(state, "p1", "qnew");
    expect(r.reachedLimit).toBe(true);
    expect(getTrackedFor(r.next, "p1")).toEqual(["q0", "q1", "q2"]);
  });

  it("isolates tracking by characterId", () => {
    let state: TrackingState = {};
    state = toggleTracked(state, "p1", "qa").next;
    state = toggleTracked(state, "p2", "qb").next;
    expect(getTrackedFor(state, "p1")).toEqual(["qa"]);
    expect(getTrackedFor(state, "p2")).toEqual(["qb"]);
  });

  it("getTrackedFor with null character returns empty", () => {
    expect(getTrackedFor({}, null).length).toBe(0);
  });

  it("untrack removes a specific id", () => {
    let state: TrackingState = {};
    state = toggleTracked(state, "p1", "qa").next;
    state = toggleTracked(state, "p1", "qb").next;
    state = untrack(state, "p1", "qa");
    expect(getTrackedFor(state, "p1")).toEqual(["qb"]);
  });

  it("pruneAgainst drops completed/failed/missing quests but keeps accepted", () => {
    let state: TrackingState = {};
    state = toggleTracked(state, "p1", "qa").next;
    state = toggleTracked(state, "p1", "qb").next;
    state = toggleTracked(state, "p1", "qghost").next;
    const next = pruneAgainst(state, "p1", [
      quest("qa", "accepted"),
      quest("qb", "completed"),
      // qghost not present in the list → also pruned
    ]);
    expect(getTrackedFor(next, "p1")).toEqual(["qa"]);
  });

  it("removes empty character buckets after pruning down to zero", () => {
    let state: TrackingState = {};
    state = toggleTracked(state, "p1", "qa").next;
    const next = pruneAgainst(state, "p1", [quest("qa", "completed")]);
    expect("p1" in (next as object)).toBe(false);
  });
});

describe("quest tracking persistence", () => {
  let storage: MemoryStorage;

  beforeEach(() => {
    storage = new MemoryStorage();
  });

  it("round-trips state through localStorage", () => {
    const initial: TrackingState = { p1: ["qa", "qb"], p2: ["qc"] };
    saveToStorage(storage, initial);
    const loaded = loadFromStorage(storage);
    expect(loaded).toEqual(initial);
  });

  it("returns {} on corrupt JSON without throwing", () => {
    storage.setItem("worldx.ui.tracked-quests.v1", "this is not json");
    expect(loadFromStorage(storage)).toEqual({});
  });

  it("ignores non-array entries and caps to MAX_TRACKED on load", () => {
    storage.setItem(
      "worldx.ui.tracked-quests.v1",
      JSON.stringify({
        p1: ["a", "b", "c", "d", "e"],
        p2: "not-an-array",
        p3: [42, "ok"],
      }),
    );
    const loaded = loadFromStorage(storage);
    expect(loaded.p1).toEqual(["a", "b", "c"]);
    expect(loaded.p2).toBeUndefined();
    expect(loaded.p3).toEqual(["ok"]);
  });
});
