// server/src/agent-brain/planning/period.ts
//
// WX-PLAN-REQ-003/005 — pure tick↔period math for the five planning periods.
//
// The planning layer uses FIVE coarse periods (morning/midday/afternoon/evening/night),
// distinct from time-helpers.ts's seven display labels. The period derives from the actual
// scene clock: startHour + tick * tickDurationMinutes (open scenes can cover only part of a
// 24h day — e.g. structure-play's 08:00 + 48×15min = 20:00). Pure, seeded-free.
//
// Spec: spec/016 (WX-PLAN-REQ-009 fixed the earlier 24h-day assumption, which skewed
// periods on open scenes whose tick count < 96).

import { PERIODS, type Period } from "./types.js";

/** Ticks per game day for the default 15-min tick on a full 24h scene (24*60/15 = 96). */
export const DEFAULT_TICKS_PER_DAY = 96;

/** Default minutes per tick (WorldX default scene config). */
export const DEFAULT_MINUTES_PER_TICK = 15;

/**
 * Map an hour-of-day [0,24) to one of the five planning periods.
 *  05–11 morning · 11–14 midday · 14–18 afternoon · 18–22 evening · 22–05 night
 * Chosen so a bar/night-market NPC's "evening/night" segments land at 18:00+ (WX-PLAN-AC-003).
 */
export function hourToPeriod(hour: number): Period {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  if (h >= 5 && h < 11) return "morning";
  if (h >= 11 && h < 14) return "midday";
  if (h >= 14 && h < 18) return "afternoon";
  if (h >= 18 && h < 22) return "evening";
  return "night";
}

/**
 * Period for a tick within the day, given the scene start hour and the REAL minutes per
 * tick (SceneConfig.tickDurationMinutes — NOT derived from a 24h-day assumption).
 * @param tick            tick within the day (0-based)
 * @param startHour       scene start hour (default 8 for the "08:00" fixtures)
 * @param minutesPerTick  scene tick duration in minutes (default 15)
 */
export function periodForTick(
  tick: number,
  startHour = 8,
  minutesPerTick = DEFAULT_MINUTES_PER_TICK,
): Period {
  const totalMinutes = startHour * 60 + tick * Math.max(1, minutesPerTick);
  const hour = (totalMinutes / 60) % 24;
  return hourToPeriod(hour);
}

/**
 * The tick index (within the day) at which the current period ends — i.e. the first tick
 * that belongs to the NEXT period, used as the default `nextWakeAt` boundary
 * (WX-PLAN-REQ-005). If no boundary occurs before `ticksPerDay` (the scene ends inside
 * the period), returns ticksPerDay.
 */
export function nextPeriodBoundaryTick(
  tick: number,
  startHour = 8,
  minutesPerTick = DEFAULT_MINUTES_PER_TICK,
  ticksPerDay = DEFAULT_TICKS_PER_DAY,
): number {
  const current = periodForTick(tick, startHour, minutesPerTick);
  for (let t = tick + 1; t < ticksPerDay; t++) {
    if (periodForTick(t, startHour, minutesPerTick) !== current) return t;
  }
  return ticksPerDay;
}

/** Index of a period in the ordered PERIODS list (morning=0 … night=4). */
export function periodIndex(period: Period): number {
  return PERIODS.indexOf(period);
}
