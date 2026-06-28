// Stable identity + short-lived dedup cache for dialogue (Phase 4).
//
// Prefer the server's conversationId. When absent, derive a deterministic
// fingerprint from (source, participants, game time, normalized first turn) so
// the same logical conversation maps to one id even if it arrives twice (API
// result + eventBus, or a duplicate event). Two different targets / ticks never
// collide.

export interface FingerprintParts {
  source: string;
  conversationId?: string | null;
  initiatorId?: string | null;
  targetId?: string | null;
  participants?: (string | null)[];
  gameDay?: number;
  gameTick?: number;
  firstTurnText?: string;
}

function norm(s: string | null | undefined): string {
  return (s ?? "").trim().toLowerCase();
}

export function computeFingerprint(p: FingerprintParts): string {
  if (p.conversationId) return `cid:${p.conversationId}`;
  const parts = [
    p.source,
    norm(p.initiatorId),
    norm(p.targetId),
    (p.participants ?? []).map(norm).sort().join(","),
    p.gameDay ?? "",
    p.gameTick ?? "",
    norm(p.firstTurnText).slice(0, 40),
  ];
  return `fp:${parts.join("|")}`;
}

/**
 * Bounded, expiring set of seen fingerprints. Used so a player dialogue arriving
 * via both the API/result path and the eventBus path opens exactly one session.
 */
export class DedupeCache {
  private seen = new Map<string, number>();
  constructor(
    private readonly maxEntries = 50,
    private readonly ttlMs = 30_000,
  ) {}

  /** Returns true if this fingerprint was already seen (within TTL); otherwise
   * records it and returns false. `now` is injected for deterministic tests. */
  seenBefore(fingerprint: string, now: number): boolean {
    const ts = this.seen.get(fingerprint);
    const fresh = ts !== undefined && now - ts < this.ttlMs;
    this.seen.set(fingerprint, now); // record / refresh
    this.evict(now); // trim TTL + cap AFTER recording so the cap is honoured
    return fresh;
  }

  has(fingerprint: string, now: number): boolean {
    const ts = this.seen.get(fingerprint);
    return ts !== undefined && now - ts < this.ttlMs;
  }

  clear(): void {
    this.seen.clear();
  }

  private evict(now: number): void {
    for (const [k, ts] of this.seen) {
      if (now - ts >= this.ttlMs) this.seen.delete(k);
    }
    while (this.seen.size > this.maxEntries) {
      const oldest = this.seen.keys().next().value;
      if (oldest === undefined) break;
      this.seen.delete(oldest);
    }
  }

  get size(): number {
    return this.seen.size;
  }
}
