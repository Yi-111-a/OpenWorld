// test/locations.test.ts
// WX-LOC-REQ-001/002 — location semantic card loader/validator + query pure functions, plus a
// regression suite against the REAL output/worlds/structure-play/config/locations.json data.

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  loadLocationCards,
  validateLocationCard,
  resolveLocationCardAt,
  locationsByOwner,
  locationsByKind,
  type LocationCard,
} from "../server/src/core/locations.js";

function tmpWorldDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-locations-"));
  fs.mkdirSync(path.join(dir, "config"), { recursive: true });
  return dir;
}

function writeLocations(worldDir: string, data: unknown): void {
  fs.writeFileSync(path.join(worldDir, "config", "locations.json"), JSON.stringify(data));
}

describe("WX-LOC-REQ-001 — loadLocationCards", () => {
  it("AC-001.1 — loads 5 well-formed cards, all fields correct", () => {
    const dir = tmpWorldDir();
    const cards = [
      { id: "a", name: "老周酒吧", kind: "bar", purpose: "喝酒的地方", owner: "npc_1", openHours: ["evening"], mapId: "m1", x: 10, y: 20 },
      { id: "b", name: "市场", kind: "market", purpose: "买卖的地方", owner: null, openHours: [], mapId: "m1", x: 30, y: 40 },
      { id: "c", name: "码头", kind: "dock", purpose: "调度的地方", owner: "npc_3", openHours: ["morning", "midday"], mapId: "m2", x: 50, y: 60 },
      { id: "d", name: "家1", kind: "home", purpose: "睡觉的地方", owner: "npc_1", openHours: ["night"], mapId: "m1", x: 70, y: 80 },
      { id: "e", name: "船坞", kind: "shipyard", purpose: "修船的地方", owner: "npc_6", openHours: ["morning"], mapId: "m2", x: 90, y: 100 },
    ];
    writeLocations(dir, cards);
    const loaded = loadLocationCards(dir);
    expect(loaded).toHaveLength(5);
    expect(loaded[0]).toEqual({
      id: "a",
      name: "老周酒吧",
      kind: "bar",
      purpose: "喝酒的地方",
      owner: "npc_1",
      openHours: ["evening"],
      mapId: "m1",
      x: 10,
      y: 20,
    });
    expect(loaded[1].owner).toBeNull();
    expect(loaded[2].openHours).toEqual(["morning", "midday"]);
  });

  it("AC-001.2 — missing file → [] (no throw)", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-locations-missing-"));
    expect(() => loadLocationCards(dir)).not.toThrow();
    expect(loadLocationCards(dir)).toEqual([]);
  });

  it("AC-001.3 — a malformed entry (missing name) is skipped; valid entries still load", () => {
    const dir = tmpWorldDir();
    writeLocations(dir, [
      { id: "ok1", name: "好地方", kind: "street", purpose: "闲逛", owner: null, openHours: [], mapId: "m1", x: 1, y: 1 },
      { id: "bad1", kind: "street", purpose: "缺名字", owner: null, openHours: [], mapId: "m1", x: 2, y: 2 }, // missing name
      { id: "ok2", name: "另一个好地方", kind: "market", purpose: "买卖", owner: null, openHours: [], mapId: "m1", x: 3, y: 3 },
    ]);
    const loaded = loadLocationCards(dir);
    expect(loaded).toHaveLength(2);
    expect(loaded.map((c) => c.id)).toEqual(["ok1", "ok2"]);
  });

  it("malformed JSON (not an array) → [] (no throw)", () => {
    const dir = tmpWorldDir();
    fs.writeFileSync(path.join(dir, "config", "locations.json"), JSON.stringify({ not: "an array" }));
    expect(() => loadLocationCards(dir)).not.toThrow();
    expect(loadLocationCards(dir)).toEqual([]);
  });

  it("corrupted JSON text → [] (no throw)", () => {
    const dir = tmpWorldDir();
    fs.writeFileSync(path.join(dir, "config", "locations.json"), "{ this is not json ][");
    expect(() => loadLocationCards(dir)).not.toThrow();
    expect(loadLocationCards(dir)).toEqual([]);
  });

  it("unknown `kind` value coerces to 'street' fallback (never throws, never drops the card)", () => {
    const dir = tmpWorldDir();
    writeLocations(dir, [
      { id: "x", name: "怪地方", kind: "spaceport", purpose: "谁知道", owner: null, openHours: [], mapId: "m1", x: 1, y: 1 },
    ]);
    const loaded = loadLocationCards(dir);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].kind).toBe("street");
  });

  it("invalid openHours entries are filtered, not fatal", () => {
    const dir = tmpWorldDir();
    writeLocations(dir, [
      { id: "x", name: "地方", kind: "street", purpose: "p", owner: null, openHours: ["morning", "not_a_period", 42], mapId: "m1", x: 1, y: 1 },
    ]);
    const loaded = loadLocationCards(dir);
    expect(loaded[0].openHours).toEqual(["morning"]);
  });
});

describe("WX-LOC-AC-001.4 — validateLocationCard", () => {
  const card: LocationCard = {
    id: "a",
    name: "地方",
    kind: "street",
    purpose: "p",
    owner: null,
    openHours: [],
    mapId: "m1",
    x: 10,
    y: 10,
  };

  it("walkable coordinate → true", () => {
    expect(validateLocationCard(card, () => true)).toBe(true);
  });
  it("unwalkable coordinate → false", () => {
    expect(validateLocationCard(card, () => false)).toBe(false);
  });
  it("known mapId + walkable → true", () => {
    expect(validateLocationCard(card, () => true, new Set(["m1", "m2"]))).toBe(true);
  });
  it("unknown mapId → false (even if walkable)", () => {
    expect(validateLocationCard(card, () => true, new Set(["m2"]))).toBe(false);
  });
  it("no checks supplied → true (structure-only validation)", () => {
    expect(validateLocationCard(card)).toBe(true);
  });
  it("isWalkable throwing → false, never propagates", () => {
    expect(() =>
      validateLocationCard(card, () => {
        throw new Error("boom");
      }),
    ).not.toThrow();
    expect(
      validateLocationCard(card, () => {
        throw new Error("boom");
      }),
    ).toBe(false);
  });
});

describe("WX-LOC-AC-001.5 — mapId membership drops unknown-map cards", () => {
  it("a card whose mapId is not in knownMapIds is dropped by the loader", () => {
    const dir = tmpWorldDir();
    writeLocations(dir, [
      { id: "known", name: "已知图", kind: "street", purpose: "p", owner: null, openHours: [], mapId: "m1", x: 1, y: 1 },
      { id: "unknown", name: "未知图", kind: "street", purpose: "p", owner: null, openHours: [], mapId: "ghost_map", x: 1, y: 1 },
    ]);
    const loaded = loadLocationCards(dir, { knownMapIds: new Set(["m1"]) });
    expect(loaded.map((c) => c.id)).toEqual(["known"]);
  });
});

describe("WX-LOC-AC-001.6 — resolveLocationCardAt", () => {
  const cards: LocationCard[] = [
    { id: "near", name: "近", kind: "street", purpose: "p", owner: null, openHours: [], mapId: "m1", x: 100, y: 100 },
    { id: "far", name: "远", kind: "street", purpose: "p", owner: null, openHours: [], mapId: "m1", x: 900, y: 900 },
    { id: "otherMap", name: "别图", kind: "street", purpose: "p", owner: null, openHours: [], mapId: "m2", x: 100, y: 100 },
  ];

  it("finds the nearest card within radius on the same map", () => {
    const r = resolveLocationCardAt(cards, "m1", 105, 105, 50);
    expect(r?.id).toBe("near");
  });

  it("cross-map coordinates never match, even at the exact same (x,y)", () => {
    const r = resolveLocationCardAt(cards, "m2", 105, 105, 50);
    expect(r?.id).toBe("otherMap");
    // Confirm m1's "near" card at the same coords is NOT what matched (different mapId).
    expect(r?.mapId).toBe("m2");
  });

  it("outside radius → null", () => {
    expect(resolveLocationCardAt(cards, "m1", 500, 500, 50)).toBeNull();
  });

  it("no cards on that map → null", () => {
    expect(resolveLocationCardAt(cards, "m3", 100, 100, 1000)).toBeNull();
  });

  it("ties (equal distance) broken by ascending id (deterministic)", () => {
    const tied: LocationCard[] = [
      { id: "z_last", name: "Z", kind: "street", purpose: "p", owner: null, openHours: [], mapId: "m1", x: 0, y: 0 },
      { id: "a_first", name: "A", kind: "street", purpose: "p", owner: null, openHours: [], mapId: "m1", x: 100, y: 0 },
    ];
    // Both are exactly 50px from (50,0).
    const r = resolveLocationCardAt(tied, "m1", 50, 0, 100);
    expect(r?.id).toBe("a_first");
  });
});

describe("WX-LOC-REQ-001 — locationsByOwner / locationsByKind", () => {
  const cards: LocationCard[] = [
    { id: "bar", name: "酒吧", kind: "bar", purpose: "p", owner: "npc_1", openHours: [], mapId: "m1", x: 0, y: 0 },
    { id: "home1", name: "家1", kind: "home", purpose: "p", owner: "npc_1", openHours: [], mapId: "m1", x: 1, y: 1 },
    { id: "home2", name: "家2", kind: "home", purpose: "p", owner: "npc_2", openHours: [], mapId: "m1", x: 2, y: 2 },
    { id: "market", name: "市场", kind: "market", purpose: "p", owner: null, openHours: [], mapId: "m1", x: 3, y: 3 },
  ];

  it("AC-001.7 — locationsByOwner returns exactly that owner's cards, preserving order", () => {
    expect(locationsByOwner(cards, "npc_1").map((c) => c.id)).toEqual(["bar", "home1"]);
    expect(locationsByOwner(cards, "npc_2").map((c) => c.id)).toEqual(["home2"]);
    expect(locationsByOwner(cards, "npc_nobody")).toEqual([]);
  });

  it("AC-001.7 — locationsByKind returns exactly that kind's cards, preserving order", () => {
    expect(locationsByKind(cards, "home").map((c) => c.id)).toEqual(["home1", "home2"]);
    expect(locationsByKind(cards, "bar").map((c) => c.id)).toEqual(["bar"]);
    expect(locationsByKind(cards, "clinic")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// WX-LOC-REQ-002 — regression against the REAL structure-play world data.
// ---------------------------------------------------------------------------

const STRUCTURE_PLAY_DIR = path.resolve(__dirname, "..", "output", "worlds", "structure-play");

function loadStructurePlayGrid(mapId: string): { gridWidth: number; gridHeight: number; tileSize: number; grid: number[][] } {
  const p = path.join(STRUCTURE_PLAY_DIR, "map", mapId, "05-walkable-grid.json");
  return JSON.parse(fs.readFileSync(p, "utf-8"));
}

function isWalkableOnRealMap(mapId: string, x: number, y: number): boolean {
  const grid = loadStructurePlayGrid(mapId);
  const gx = Math.floor(x / grid.tileSize);
  const gy = Math.floor(y / grid.tileSize);
  if (gx < 0 || gy < 0 || gx >= grid.gridWidth || gy >= grid.gridHeight) return false;
  return grid.grid[gy]?.[gx] === 0;
}

describe("WX-LOC-AC-002 — real structure-play world data regression", () => {
  const worldJson = JSON.parse(
    fs.readFileSync(path.join(STRUCTURE_PLAY_DIR, "config", "world.json"), "utf-8"),
  );
  const knownMapIds = new Set(worldJson.maps.map((m: { id: string }) => m.id));

  function loadReal(): LocationCard[] {
    return loadLocationCards(STRUCTURE_PLAY_DIR, {
      knownMapIds,
      isWalkable: () => true, // structural pass; per-card walkability re-checked below (AC-002.3)
    });
  }

  it("AC-002.1 — 20 cards load; exactly 6 are kind=home, one per NPC, owners all distinct", () => {
    const cards = loadReal();
    expect(cards).toHaveLength(20);
    const homes = locationsByKind(cards, "home");
    expect(homes).toHaveLength(6);
    const owners = homes.map((c) => c.owner);
    expect(new Set(owners).size).toBe(6);
    expect(new Set(owners)).toEqual(new Set(["npc_1", "npc_2", "npc_3", "npc_4", "npc_5", "npc_6"]));
  });

  it("AC-002.2 — each NPC has exactly 1 home card + exactly 1 workplace card", () => {
    const cards = loadReal();
    const expectedWorkNames: Record<string, string> = {
      npc_1: "老周酒吧",
      npc_2: "小蕾改装间",
      npc_3: "陈叔码头调度室",
      npc_4: "阿海泊位",
      npc_5: "苏姐夜市摊",
      npc_6: "铁锤船坞",
    };
    for (const npcId of Object.keys(expectedWorkNames)) {
      const owned = locationsByOwner(cards, npcId);
      const homes = owned.filter((c) => c.kind === "home");
      const workplaces = owned.filter((c) => c.kind !== "home");
      expect(homes, `npcId=${npcId}`).toHaveLength(1);
      expect(workplaces, `npcId=${npcId}`).toHaveLength(1);
      expect(workplaces[0].name).toBe(expectedWorkNames[npcId]);
    }
  });

  it("AC-002.3 — all 20 cards' coordinates are walkable on the REAL walkable-grid data (regression guard)", () => {
    const cards = loadLocationCards(STRUCTURE_PLAY_DIR, { knownMapIds }); // no isWalkable override
    // Loader without isWalkable does structural-only validation; verify walkability ourselves so
    // a future world regeneration that shifts tiles under these fixed coordinates is caught.
    expect(cards).toHaveLength(20);
    for (const card of cards) {
      expect(
        isWalkableOnRealMap(card.mapId, card.x, card.y),
        `card ${card.id} (${card.name}) at (${card.x},${card.y}) on ${card.mapId} is not walkable`,
      ).toBe(true);
    }
  });

  it("AC-002.3b — validateLocationCard against the REAL grid returns true for every card", () => {
    const cards = loadLocationCards(STRUCTURE_PLAY_DIR, { knownMapIds });
    for (const card of cards) {
      const ok = validateLocationCard(card, (x, y) => isWalkableOnRealMap(card.mapId, x, y), knownMapIds);
      expect(ok, `card ${card.id}`).toBe(true);
    }
  });

  it("AC-002.4 — world.json's new mainAreaPoints are ADDITIVE: the original 12 points (3 per map × 4 maps) are byte-unchanged", () => {
    const ORIGINAL: Record<string, { id: string; x: number; y: number }[]> = {
      cell_0_0: [
        { id: "point_0", x: 512, y: 512 },
        { id: "point_1", x: 776, y: 264 },
        { id: "point_2", x: 264, y: 776 },
      ],
      cell_0_1: [
        { id: "point_0", x: 512, y: 512 },
        { id: "point_1", x: 264, y: 264 },
        { id: "point_2", x: 824, y: 504 },
      ],
      cell_1_0: [
        { id: "point_0", x: 512, y: 512 },
        { id: "point_1", x: 264, y: 264 },
        { id: "point_2", x: 808, y: 552 },
      ],
      cell_1_1: [
        { id: "point_0", x: 520, y: 424 },
        { id: "point_1", x: 264, y: 264 },
        { id: "point_2", x: 792, y: 472 },
      ],
    };
    for (const map of worldJson.maps as { id: string; mainAreaPoints: { id: string; x: number; y: number }[] }[]) {
      const expectedOriginal = ORIGINAL[map.id];
      for (const orig of expectedOriginal) {
        const found = map.mainAreaPoints.find((p) => p.id === orig.id);
        expect(found, `map ${map.id} point ${orig.id} missing`).toBeDefined();
        expect(found!.x).toBe(orig.x);
        expect(found!.y).toBe(orig.y);
      }
      // Additive: at least the original 3 remain, and the map has MORE than 3 now (new points added).
      expect(map.mainAreaPoints.length).toBeGreaterThan(expectedOriginal.length);
    }
  });
});
