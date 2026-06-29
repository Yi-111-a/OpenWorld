// Role-scoped quest tracking store (Phase 6).
//
// Tracked quests are pure UI state: they decide which (up to MAX_TRACKED)
// accepted quests appear in the HUD QuestTracker. They never modify server
// state and the server is never queried for them.
//
// Storage:
//   localStorage["worldx.ui.tracked-quests.v1"] = {
//     "<characterId>": ["quest-a", "quest-b"]
//   }
//
// Rules (per spec §16):
//   - At most MAX_TRACKED (3) ids per character.
//   - New accepted quests are auto-tracked iff under the cap.
//   - completed / failed / unknown quests are pruned on every quests-query result.
//   - Switching the controlled character changes which list is active — no leakage.
//   - The store only holds ids; never copies QuestInfo bodies.
//
// All mutation goes through pure reducers (TrackingReducers) for testability.
// React subscribes via useSyncExternalStore.

import { useSyncExternalStore } from "react";
import type { QuestInfo } from "../../types/api";

export const MAX_TRACKED = 3;
export const STORAGE_KEY = "worldx.ui.tracked-quests.v1";

export type TrackingState = Readonly<Record<string, ReadonlyArray<string>>>;

// ── Pure reducers ──────────────────────────────────────────────────────────

export function getTrackedFor(
  state: TrackingState,
  characterId: string | null,
): ReadonlyArray<string> {
  if (!characterId) return EMPTY;
  return state[characterId] ?? EMPTY;
}

const EMPTY: ReadonlyArray<string> = Object.freeze([]);

export interface ToggleResult {
  next: TrackingState;
  reachedLimit: boolean;
}

export function toggleTracked(
  state: TrackingState,
  characterId: string,
  questId: string,
): ToggleResult {
  const cur = state[characterId] ?? EMPTY;
  if (cur.includes(questId)) {
    const next = cur.filter((id) => id !== questId);
    return { next: setForCharacter(state, characterId, next), reachedLimit: false };
  }
  if (cur.length >= MAX_TRACKED) {
    return { next: state, reachedLimit: true };
  }
  return {
    next: setForCharacter(state, characterId, [...cur, questId]),
    reachedLimit: false,
  };
}

export function autoTrackOnAccept(
  state: TrackingState,
  characterId: string,
  questId: string,
): ToggleResult {
  const cur = state[characterId] ?? EMPTY;
  if (cur.includes(questId)) return { next: state, reachedLimit: false };
  if (cur.length >= MAX_TRACKED) return { next: state, reachedLimit: true };
  return {
    next: setForCharacter(state, characterId, [...cur, questId]),
    reachedLimit: false,
  };
}

export function untrack(
  state: TrackingState,
  characterId: string,
  questId: string,
): TrackingState {
  const cur = state[characterId] ?? EMPTY;
  if (!cur.includes(questId)) return state;
  return setForCharacter(state, characterId, cur.filter((id) => id !== questId));
}

/** Drop ids that no longer exist or are terminal (completed / failed). */
export function pruneAgainst(
  state: TrackingState,
  characterId: string,
  quests: ReadonlyArray<QuestInfo>,
): TrackingState {
  const cur = state[characterId];
  if (!cur || cur.length === 0) return state;
  const alive = new Set<string>();
  for (const q of quests) {
    if (q.status === "accepted") alive.add(q.id);
  }
  const next = cur.filter((id) => alive.has(id));
  if (next.length === cur.length) return state;
  return setForCharacter(state, characterId, next);
}

function setForCharacter(
  state: TrackingState,
  characterId: string,
  ids: ReadonlyArray<string>,
): TrackingState {
  if (ids.length === 0) {
    if (!(characterId in state)) return state;
    const next: Record<string, ReadonlyArray<string>> = { ...state };
    delete next[characterId];
    return next;
  }
  return { ...state, [characterId]: Object.freeze([...ids]) };
}

// ── Persistence ────────────────────────────────────────────────────────────

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function loadFromStorage(storage: StorageLike): TrackingState {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, ReadonlyArray<string>> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(v)) continue;
      const ids = v.filter((x): x is string => typeof x === "string").slice(0, MAX_TRACKED);
      if (ids.length > 0) out[k] = Object.freeze(ids);
    }
    return out;
  } catch {
    return {};
  }
}

export function saveToStorage(storage: StorageLike, state: TrackingState): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* localStorage unavailable / quota — non-fatal, tracking just won't persist. */
  }
}

// ── React store ────────────────────────────────────────────────────────────
// One module-level store so every consumer (HUD tracker / journal / mutation)
// sees the same state without prop drilling. Subscribers are notified ONLY
// when the state reference changes.

type Listener = () => void;

class QuestTrackingStore {
  private state: TrackingState;
  private listeners = new Set<Listener>();
  private storage: StorageLike | null;

  constructor(storage: StorageLike | null) {
    this.storage = storage;
    this.state = storage ? loadFromStorage(storage) : {};
  }

  getState(): TrackingState {
    return this.state;
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  setState(next: TrackingState): void {
    if (next === this.state) return;
    this.state = next;
    if (this.storage) saveToStorage(this.storage, next);
    for (const l of this.listeners) l();
  }

  /** Test-only reset. */
  _reset(initial: TrackingState = {}): void {
    this.state = initial;
    for (const l of this.listeners) l();
  }
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof localStorage === "undefined") return null;
    // Touch a probe key to confirm storage is usable (private mode disables it).
    const probe = "__worldx_quest_probe__";
    localStorage.setItem(probe, "1");
    localStorage.removeItem(probe);
    return localStorage;
  } catch {
    return null;
  }
}

const singleton = new QuestTrackingStore(getDefaultStorage());

export function getQuestTrackingStore(): QuestTrackingStore {
  return singleton;
}

export function useQuestTrackingState(): TrackingState {
  return useSyncExternalStore(
    singleton.subscribe,
    () => singleton.getState(),
    () => singleton.getState(),
  );
}

export function useTrackedQuestIds(characterId: string | null): ReadonlyArray<string> {
  const state = useQuestTrackingState();
  return getTrackedFor(state, characterId);
}

/** Imperative actions for React components. Stable identity. */
export const questTrackingActions = {
  toggle(characterId: string, questId: string): ToggleResult {
    const r = toggleTracked(singleton.getState(), characterId, questId);
    singleton.setState(r.next);
    return r;
  },
  untrack(characterId: string, questId: string): void {
    singleton.setState(untrack(singleton.getState(), characterId, questId));
  },
  autoTrack(characterId: string, questId: string): ToggleResult {
    const r = autoTrackOnAccept(singleton.getState(), characterId, questId);
    singleton.setState(r.next);
    return r;
  },
  prune(characterId: string, quests: ReadonlyArray<QuestInfo>): void {
    singleton.setState(pruneAgainst(singleton.getState(), characterId, quests));
  },
} as const;

/** Test-only escape hatch. Production code never imports this. */
export function __resetQuestTrackingForTests(initial: TrackingState = {}): void {
  singleton._reset(initial);
}
