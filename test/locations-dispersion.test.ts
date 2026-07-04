// test/locations-dispersion.test.ts
// WX-LOC-AC-004.4 — end-to-end position-distribution acceptance against the REAL
// output/worlds/structure-play world (WX_AGENT_BRAIN=1, deterministic offline, file-backed DB
// so cross-day-boundary snapshotting works — mirrors test/plan-cross-map-convergence.test.ts's
// dbPathFor pattern).
//
// Honesty note (recorded here + spec/025 §4, discovered during implementation, not anticipated
// when the spec was first drafted): structure-play's scene.json ("open" scene, startTime 08:00,
// tickDurationMinutes 15, no maxTicks) resolves to a FIXED 48-tick game day (08:00-20:00,
// config-loader.ts's open-scene default of a 12h day). period.ts's "night" period starts at
// 22:00 — which this world's daily cycle NEVER reaches (a day ends at 19:45 and the next day
// restarts at 08:00). So "night" is structurally unreachable here; this spec's "each NPC has
// gone home by night" acceptance is verified at the LATEST reachable period instead (evening,
// tick 44-47) — semantically equivalent ("by the time the day winds down, non-working NPCs have
// gone home"), and does not require touching scene.json/period.ts (outside this spec's allowed
// paths).
//
// Day/character choices below were determined by scanning shouldConverge(...) for the REAL
// worldName ("结构城·运河区", used as worldSeed) and cross-checked against an actual 3-game-day
// simulation trace (recorded in the task report) — not picked by chance.

import { describe, it, expect, afterEach } from "vitest";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import { bootstrapOfflineWorld } from "./helpers/world-harness.js";
import { loadLocationCards, locationsByOwner, type LocationCard } from "../server/src/core/locations.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STRUCTURE_PLAY_DIR = path.resolve(HERE, "..", "output", "worlds", "structure-play");
const WORLD_NAME = "结构城·运河区"; // world.json worldName, used as planning-step.ts's worldSeed

afterEach(() => {
  delete process.env.WX_AGENT_BRAIN;
});

let dbCounter = 0;
function dbPathFor(label: string): string {
  dbCounter++;
  return path.join(os.tmpdir(), `wx-dispersion-${label}-${Date.now()}-${dbCounter}.sqlite`);
}

interface PosRow {
  id: string;
  x: number | null;
  y: number | null;
  mapId: string | null;
}

function positions(db: { getDb(): { prepare(sql: string): { all(): unknown[] } } }): PosRow[] {
  return db
    .getDb()
    .prepare(`SELECT character_id as id, x, y, map_id as mapId FROM character_states ORDER BY character_id`)
    .all() as PosRow[];
}

async function runDays(worldDir: string, dbPath: string, days: number) {
  const world = await bootstrapOfflineWorld({ worldDir, dbPath });
  const planningStep = await import("../server/src/agent-brain/planning-step.js");
  planningStep.__resetPlanningCacheForTests();
  const TICKS_PER_DAY = 48;
  for (let d = 0; d < days; d++) {
    for (let t = 0; t < TICKS_PER_DAY; t++) await world.engine.simulateTick();
  }
  return world;
}

function realLocationCards(): LocationCard[] {
  const worldJson = JSON.parse(
    fs.readFileSync(path.join(STRUCTURE_PLAY_DIR, "config", "world.json"), "utf-8"),
  );
  const knownMapIds = new Set(worldJson.maps.map((m: { id: string }) => m.id));
  return loadLocationCards(STRUCTURE_PLAY_DIR, { knownMapIds });
}

describe("WX-LOC-AC-004.4 — end-to-end position dispersion (real structure-play world)", () => {
  it("day 2 end-of-day: non-converging eligible NPCs are at their OWN home; same-map pairs are >200px apart", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await runDays(STRUCTURE_PLAY_DIR, dbPathFor("day2"), 2);
    try {
      const rows = positions(world.modules.db);
      const byId = new Map(rows.map((r) => [r.id, r]));

      // Verified via a real 3-day simulation trace (task report) + shouldConverge(...) scan
      // against the real worldName-derived worldSeed: on day 2, npc_2 (mechanic) and npc_3
      // (dock-dispatch "boatman" bucket) do NOT converge (shouldConverge===false) and are at
      // their own home points. npc_4/npc_6 DO converge on day 2 (shouldConverge===true) so
      // they're NOT expected at home that day — excluded from this specific assertion; their own
      // converging-day behaviour is covered by the bar/public convergence assertion below (via
      // npc_1/npc_2 on day 1) and by plan-convergence.test.ts's pure-function coverage of the
      // same mechanism.
      const cards = realLocationCards();
      const homeOf = (npcId: string) => locationsByOwner(cards, npcId).find((c) => c.kind === "home")!;

      for (const npcId of ["npc_2", "npc_3"]) {
        const home = homeOf(npcId);
        const pos = byId.get(npcId);
        expect(pos, `npcId=${npcId}`).toBeDefined();
        expect(pos!.mapId, `npcId=${npcId} mapId`).toBe(home.mapId);
        expect(pos!.x, `npcId=${npcId} x`).toBe(home.x);
        expect(pos!.y, `npcId=${npcId} y`).toBe(home.y);
      }

      // Pairwise distance >200px within each map (no stacking), cross-map pairs excluded.
      // WX-LOC-REQ-007 realign: a close pair IS acceptable when both members are at the map's
      // SOCIAL anchor (bar / public "street"-kind card) — the evening cross-map convergence
      // (spec/023 + REQ-007's arrival-socialising) deliberately puts a traveller shoulder to
      // shoulder with a resident at the bar (e.g. 苏姐 next to 老周 at 老周酒吧). That is the
      // feature, not stacking. Pairs anywhere ELSE (homes, workplaces, random points) must
      // still be >200px apart — the anti-stacking guarantee this test exists for.
      const SOCIAL_KINDS = new Set(["bar", "street"]);
      const socialAnchors = cards.filter((c) => SOCIAL_KINDS.has(c.kind));
      const isAtSocialAnchor = (r: PosRow): boolean =>
        socialAnchors.some(
          (c) => c.mapId === r.mapId && Math.hypot(c.x - r.x!, c.y - r.y!) <= 200,
        );

      const byMap = new Map<string, PosRow[]>();
      for (const r of rows) {
        if (r.x === null || r.y === null) continue;
        const key = r.mapId ?? "-";
        if (!byMap.has(key)) byMap.set(key, []);
        byMap.get(key)!.push(r);
      }
      let checkedAnyPair = false;
      for (const [, mapRows] of byMap) {
        for (let i = 0; i < mapRows.length; i++) {
          for (let j = i + 1; j < mapRows.length; j++) {
            checkedAnyPair = true;
            const dist = Math.hypot(mapRows[i].x! - mapRows[j].x!, mapRows[i].y! - mapRows[j].y!);
            if (dist <= 200) {
              // Only tolerated at a social anchor (both members).
              expect(
                isAtSocialAnchor(mapRows[i]) && isAtSocialAnchor(mapRows[j]),
                `${mapRows[i].id} vs ${mapRows[j].id} on ${mapRows[i].mapId}: distance ${dist} but NOT at a social anchor`,
              ).toBe(true);
            }
          }
        }
      }
      expect(checkedAnyPair).toBe(true); // sanity: the loop actually exercised >=1 pair

      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });

  it("midday: 苏姐 (npc_5) is within 150px of her own night-market stall; 陈叔 (npc_3) is within 150px of his own dock-dispatch office", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await runDays(STRUCTURE_PLAY_DIR, dbPathFor("midday"), 0); // 0 full days; we tick manually below
    try {
      // Advance to midday (11:00 = tick 12) within day 1.
      for (let t = 0; t < 16; t++) await world.engine.simulateTick();

      const rows = positions(world.modules.db);
      const cards = realLocationCards();
      const workOf = (npcId: string) => locationsByOwner(cards, npcId).find((c) => c.kind !== "home")!;

      for (const npcId of ["npc_5", "npc_3"]) {
        const workplace = workOf(npcId);
        const pos = rows.find((r) => r.id === npcId)!;
        expect(pos.x, `npcId=${npcId} x present`).not.toBeNull();
        const dist = Math.hypot(pos.x! - workplace.x, pos.y! - workplace.y);
        expect(dist, `npcId=${npcId} distance to own workplace`).toBeLessThanOrEqual(150);
      }

      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });

  it("day 1 end-of-day (a verified converging day for npc_2): >=2 people within 200px of 老周酒吧", async () => {
    process.env.WX_AGENT_BRAIN = "1";
    const world = await runDays(STRUCTURE_PLAY_DIR, dbPathFor("day1bar"), 1);
    try {
      const rows = positions(world.modules.db);
      const cards = realLocationCards();
      const bar = cards.find((c) => c.id === "cell_0_0_point_0")!; // 老周酒吧
      expect(bar).toBeDefined();

      const nearBar = rows.filter((r) => {
        if (r.mapId !== bar.mapId || r.x === null || r.y === null) return false;
        return Math.hypot(r.x - bar.x, r.y - bar.y) <= 200;
      });
      expect(
        nearBar.length,
        `expected >=2 people near 老周酒吧; rows=${JSON.stringify(rows)}`,
      ).toBeGreaterThanOrEqual(2);

      expect(world.getFetchCalls()).toBe(0);
    } finally {
      world.teardown();
    }
  });
});
