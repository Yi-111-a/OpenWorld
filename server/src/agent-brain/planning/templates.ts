// server/src/agent-brain/planning/templates.ts
//
// WX-PLAN-REQ-001/013 — occupation daily-routine templates (offline deterministic).
//
// Maps a character `role` string to one of a small set of routine buckets by KEYWORD
// (bartender / stall-vendor / foreman / mechanic / boatman / generic fallback), then emits
// a five-segment DailyTemplate. Templates speak in abstract PlaceKinds + ActivityTags —
// NEVER hardcoded coordinates or world-specific location ids (those are resolved later by a
// PlaceResolver). The bucket choice + a "wander block" placement are seeded, so the same
// (role, seed) yields a byte-identical template. Pure, non-throwing, no DB, no wall-clock.
//
// The role keywords are matched on the raw (Chinese) role strings of the shipped NPCs
// (酒吧老板/改装技师/码头调度/驳船船工/夜市摊主/船坞工头) but generalise: matching is by
// substring keyword, and any unmatched role falls to the generic bucket (five segments,
// never throws). We do NOT hardcode the six specific NPC ids (WX-PLAN-REQ-001).
//
// WX-PLAN-REQ-013 (spec/019 §5 第二步「汇聚窗口」) — evening/morning-midday segments are tuned
// so MOST buckets share a placeKind with other buckets on the same map at the same period,
// so the (new, spec/019) named world-resolver semantic match (WX-PLAN-REQ-012) sends them to
// the SAME anchor point ("酒吧" in the evening, "市场"/"夜市" in the morning/midday) — this is
// what produces observable convergence (≥2 NPCs within WANDER_RADIUS_PX of each other) instead
// of everyone independently wandering. `bartender`'s own workplace IS the convergence point
// (unchanged: they already work "work" in the evening, which resolves to their bar anchor via
// anchorPointId); `vendor`'s own workplace IS the market/night-market (unchanged: their whole
// identity is trading there — folding them into the "go relax at the bar" pattern would erase
// their profession). Every other bucket (foreman/mechanic/boatman/generic) gets its evening
// mingling segment repointed from "market"/"public" busywork to an explicit "public" bar-visit
// (semantic match hits "酒吧"), and its midday segment repointed to "market" (semantic match
// hits "市场"/"夜市") so it shares an anchor with the vendor/bartender's own market/trade time.
//
// Design provenance: the broad-strokes daily agenda idea is adapted (TS rewrite) from
// Stanford Generative Agents plan.py (Apache-2.0). Spec: spec/016, spec/019.

import { PERIODS, type DailyTemplate, type Period, type TemplateItem } from "./types.js";
import { mulberry32 } from "./seed.js";
import { shouldConverge } from "./convergence.js";

/**
 * WX-LOC-REQ-004 (spec/025 §4) — the buckets whose evening/midday "convergence window" segments
 * are eligible for the probabilistic narrowing below. bartender/vendor are EXCLUDED: their own
 * evening/midday IS their own workplace already (spec/019's existing design — folding them into
 * the "go socialise" pattern would erase their profession), so `shouldConverge` never applies to
 * them; their template segments are returned completely untouched (WX-LOC-AC-004.3).
 */
const CONVERGENCE_ELIGIBLE_BUCKETS: ReadonlySet<RoleBucket> = new Set([
  "foreman",
  "mechanic",
  "boatman",
  "generic",
]);

/** A role bucket identifier. */
export type RoleBucket =
  | "bartender"
  | "vendor"
  | "foreman"
  | "mechanic"
  | "boatman"
  | "generic";

/**
 * Keyword → bucket table. First matching keyword (in listed order) wins. Keywords are
 * substrings of the role string (Chinese or English), so "酒吧老板" → bartender via "酒",
 * "夜市摊主" → vendor via "摊"/"市", "船坞工头"/"工头" → foreman, "改装技师"/"技师" →
 * mechanic, "驳船船工"/"船工" → boatman. English aliases included for bilingual worlds.
 */
const KEYWORD_BUCKETS: { keywords: string[]; bucket: RoleBucket }[] = [
  { keywords: ["酒", "bar", "tavern", "pub"], bucket: "bartender" },
  { keywords: ["摊", "市", "vendor", "stall", "market", "merchant"], bucket: "vendor" },
  { keywords: ["工头", "领班", "foreman", "boss", "supervisor"], bucket: "foreman" },
  { keywords: ["技师", "技工", "修", "mechanic", "engineer", "smith"], bucket: "mechanic" },
  { keywords: ["船工", "船夫", "码头", "调度", "boat", "dock", "sailor", "porter"], bucket: "boatman" },
];

/** Classify a role string into a bucket (generic fallback for anything unmatched). */
export function bucketForRole(role: string | undefined | null): RoleBucket {
  const r = (role ?? "").trim();
  if (r.length === 0) return "generic";
  for (const entry of KEYWORD_BUCKETS) {
    if (entry.keywords.some((k) => r.includes(k))) return entry.bucket;
  }
  return "generic";
}

/** Build a single item (helper to keep the tables terse). */
function item(
  period: Period,
  plan: string,
  motivation: string,
  placeKind: TemplateItem["placeKind"],
  activityTag: TemplateItem["activityTag"],
  wander = false,
): TemplateItem {
  return { period, plan, motivation, placeKind, activityTag, wander };
}

/**
 * The routine tables. Each is a full five-segment list in fixed period order. Exactly ONE
 * "wander block" candidate segment is flagged per routine (the mingling segment); the seed
 * only decides the wander destination within that place, keeping the schedule structure fixed.
 */
const ROUTINES: Record<RoleBucket, TemplateItem[]> = {
  bartender: [
    item("morning", "采买酒水、打理店面", "备好今日营生", "market", "trade"),
    item("midday", "在店里备料、算账", "把生意做稳当", "work", "work"),
    item("afternoon", "在街面上转转、招揽熟客", "多招呼几个客人", "public", "socialize", true),
    item("evening", "开门营业、招呼客人", "傍晚是店里最热闹的时候", "work", "open_shop"),
    item("night", "守店打烊、盘点", "撑到最后一个客人走", "work", "open_shop"),
  ],
  vendor: [
    item("morning", "进货、备摊", "备齐今天要卖的货", "market", "trade"),
    item("midday", "在市场吆喝叫卖", "趁人多多卖点", "market", "trade"),
    item("afternoon", "歇口气、和邻摊闲聊", "松快一下顺带打听行情", "public", "socialize", true),
    item("evening", "出夜市摆摊", "夜市才是好生意", "work", "open_shop"),
    item("night", "收摊、清点营收", "把今天的账收利索", "home", "rest"),
  ],
  foreman: [
    item("morning", "到工地点名、派活", "把今天的工程安排下去", "work", "work"),
    // WX-PLAN-REQ-013 — midday market run (semantic match → "市场"/"夜市" anchor), shares a
    // convergence point with vendor's own midday trading and bartender's morning market run.
    item("midday", "上市场采买工地要用的物件", "工期不能耽误，缺什么得去置办", "market", "trade"),
    item("afternoon", "在工地周边走动、协调", "哪儿卡住了就去哪儿", "public", "socialize", true),
    // WX-PLAN-REQ-013 — evening bar visit (semantic match → "酒吧" anchor), converges with
    // bartender's own evening work anchor instead of a separate unnamed "market" busywork stop.
    item("evening", "收工、去酒吧喝一杯", "累了一天松快松快", "public", "socialize"),
    item("night", "回住处歇息", "养足精神明天接着干", "home", "rest"),
  ],
  mechanic: [
    item("morning", "开工、检修机件", "手上的活要按时交", "work", "work"),
    // WX-PLAN-REQ-013 — midday market run for parts (semantic match → "市场"/"夜市" anchor).
    item("midday", "上市场找配件", "手头的活缺零件，得去置办", "market", "trade"),
    item("afternoon", "取料、找配件", "缺件就得去张罗", "work", "trade", true),
    // WX-PLAN-REQ-013 — evening bar visit (semantic match → "酒吧" anchor).
    item("evening", "收拾工具、去酒吧和熟人聊技术", "交流交流手艺，松快松快", "public", "socialize"),
    item("night", "回住处休息", "睡足了手才稳", "home", "rest"),
  ],
  boatman: [
    item("morning", "到码头等活、装卸", "有活就得赶早", "work", "work"),
    // WX-PLAN-REQ-013 — midday market run (semantic match → "市场"/"夜市" anchor).
    item("midday", "上市场买些补给", "跑船在外，趁午间补些吃食用度", "market", "trade"),
    item("afternoon", "码头边歇脚、闲话", "歇口气打听哪儿有活", "work", "socialize", true),
    // WX-PLAN-REQ-013 — evening bar visit (semantic match → "酒吧" anchor), replaces the old
    // unnamed "market, eat" stop so it converges with the town's evening social anchor.
    item("evening", "收工、去酒吧犒劳自己", "干完活喝一杯解解乏", "public", "eat"),
    item("night", "回住处歇息", "明天还得早起", "home", "rest"),
  ],
  generic: [
    item("morning", "料理自己的事务", "把一天的正事办了", "work", "work"),
    // WX-PLAN-REQ-013 — midday market run (semantic match → "市场"/"夜市" anchor).
    item("midday", "上市场逛逛、置办点用度", "认真做好本分之余，也得张罗日子", "market", "trade"),
    item("afternoon", "在街面上走动、和人闲聊", "透透气会会熟人", "public", "socialize", true),
    // WX-PLAN-REQ-013 — evening bar visit (semantic match → "酒吧" anchor).
    item("evening", "去酒吧坐坐、听听街坊闲话", "一天忙完，就想找个热闹地方歇歇", "public", "socialize"),
    item("night", "回住处休息", "早点歇着", "home", "rest"),
  ],
};

/**
 * Build a deterministic five-segment template for a role + seed. The routine is chosen by
 * role keyword; the seed perturbs only wander (which candidate wander segment stays a wander
 * block if a routine had several — here each routine already has exactly one, so the seed is
 * reserved for stable future use and does not change the segment structure). Always returns
 * exactly the five periods in order. Never throws.
 */
export function buildDailyTemplate(role: string | undefined | null, seed: number): DailyTemplate {
  const bucket = bucketForRole(role);
  const base = ROUTINES[bucket];
  // Touch the PRNG deterministically so the seed is consumed (keeps the API seed-driven and
  // gives us a stable hook for future per-day variation without changing today's structure).
  const rand = mulberry32(seed >>> 0);
  void rand();

  // Defensive copy in period order (never mutate the shared table).
  const byPeriod = new Map<Period, TemplateItem>(base.map((it) => [it.period, it]));
  const items: TemplateItem[] = PERIODS.map((p) => {
    const src = byPeriod.get(p);
    // Every routine defines all five; the fallback keeps the contract even if a table drifts.
    return src
      ? { ...src }
      : item(p, "打理自己的事", "过好这一天", "home", "rest", false);
  });

  return { roleBucket: bucket, items };
}

/**
 * WX-LOC-REQ-007 (spec/025 §7) — away-from-home override: when an NPC's daily plan is being
 * rebuilt while it is NOT on its own home map (evening convergence travel landed it elsewhere),
 * its evening segment becomes a generic PUBLIC socialising stop ("出门在外找个热闹地方坐坐")
 * instead of its occupation template. Rationale (真机 finding): a stranded vendor's evening
 * `work/open_shop` segment semantic-matched the DESTINATION map's work-keyword building — 苏姐
 * ended up "tending" 铁锤's shipyard 500px away from everyone, so the travel produced zero
 * social contact. You travelled to socialise; away from home, evening = the local public anchor
 * (酒吧/茶室/桥头 keyword pool), which is exactly where the destination's residents converge.
 * Other segments are untouched (morning triggers the return trip before they matter,
 * WX-LOC-REQ-007's planFollowMove wiring). Pure; never mutates the input.
 */
export function applyAwayFromHomeOverride(template: DailyTemplate): DailyTemplate {
  const items = template.items.map((it) => {
    if (it.period === "evening") {
      return {
        ...it,
        placeKind: "public" as const,
        activityTag: "socialize" as const,
        wander: false,
        plan: "出门在外，找个热闹地方坐坐",
        motivation: "人生地不熟，去人多的地方凑凑热闹",
      };
    }
    return { ...it };
  });
  return { roleBucket: template.roleBucket, items };
}

/**
 * WX-LOC-REQ-004 (spec/025 §4) — narrow the spec/019 convergence window: for the four
 * "convergence-eligible" buckets (foreman/mechanic/boatman/generic — see
 * CONVERGENCE_ELIGIBLE_BUCKETS), on days `shouldConverge(...)` is false, rewrite:
 *   - the midday segment (was placeKind "market") → placeKind "work", activityTag "work"
 *     (stay at their own workplace instead of the market run);
 *   - the evening segment (was placeKind "public") → placeKind "home", activityTag "rest"
 *     (go home instead of the bar).
 * bartender/vendor are NEVER touched (their own midday/evening segments were never "market"/
 * "public" convergence stops to begin with — WX-LOC-AC-004.3). Days where shouldConverge is TRUE
 * are returned byte-identical to the input template (spec/019 behaviour preserved,
 * WX-LOC-AC-004.2). Pure; never mutates the input template. Returns a new DailyTemplate.
 */
export function applyConvergenceNarrowing(
  template: DailyTemplate,
  characterId: string,
  gameDay: number,
  worldSeed: number | string,
): DailyTemplate {
  const bucket = template.roleBucket as RoleBucket;
  if (!CONVERGENCE_ELIGIBLE_BUCKETS.has(bucket)) {
    return { roleBucket: template.roleBucket, items: template.items.map((it) => ({ ...it })) };
  }

  const converges = shouldConverge(characterId, gameDay, worldSeed);
  const items = template.items.map((it) => {
    if (!converges && it.period === "midday" && it.placeKind === "market") {
      return {
        ...it,
        placeKind: "work" as const,
        activityTag: "work" as const,
        plan: "在自己的活计上多守一会儿",
        motivation: "今天不去凑市场的热闹，先把手头的事办好",
      };
    }
    if (!converges && it.period === "evening" && it.placeKind === "public") {
      return {
        ...it,
        placeKind: "home" as const,
        activityTag: "rest" as const,
        wander: false,
        plan: "收工回家歇着",
        motivation: "今天不去酒吧凑热闹，早点回去歇着",
      };
    }
    return { ...it };
  });

  return { roleBucket: template.roleBucket, items };
}
