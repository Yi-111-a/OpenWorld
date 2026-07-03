// server/src/agent-brain/planning/seed.ts
//
// WX-PLAN-REQ-001 — deterministic seeding for the planner. Same (worldSeed, characterId,
// gameDay) → same seed → same plan + same wander destinations. No wall-clock, no Math.random.
// Spec: spec/016 (red line "确定性可复现").

/** FNV-1a-ish string hash → 32-bit unsigned. Stable across platforms. */
export function hashString(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** Compose the canonical per-NPC-per-day plan seed. */
export function planSeed(worldSeed: number | string, characterId: string, gameDay: number): number {
  return hashString(`${worldSeed}|${characterId}|${gameDay}`) >>> 0;
}

/** mulberry32 — same PRNG family the offline harness uses (byte-identical sequences). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
