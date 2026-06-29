// Quest presentation types (Phase 6). The UI consumes ONLY these — never the
// raw QuestInfo wire shape. The adapter (quest-adapter.ts) lifts a real
// QuestInfo into a QuestViewModel; the derived-state module computes
// presentation flags. `serverStatus` is always authoritative.
//
// Rules baked into this domain:
//   - No quantity / progress numbers are invented from `title`/`description`.
//   - `rewardGold` is shown ONLY when the server actually returned > 0.
//   - `presentationState === "ready_to_complete"` is a HINT, not a promise; the
//     server still adjudicates.

import type { QuestInfo } from "../../types/api";

export type QuestServerStatus = QuestInfo["status"];

export type QuestPresentationState =
  | "offered"
  | "in_progress"
  | "ready_to_complete"
  | "completed";

export interface QuestCompletionHint {
  /** unknown = cannot reason about it; not_ready / possibly_ready ⇒ best-effort. */
  state: "unknown" | "not_ready" | "possibly_ready";
  /** i18n key explaining the hint (e.g. ui.quest.possiblyReady). Never raw text. */
  reasonKey?: string;
}

export interface QuestViewModel {
  /** Identity — same as the server quest id. */
  id: string;
  /** NPC id who issued the quest (immutable on the server). */
  giverId: string;
  /** "fetch" | "deliver" | "talk" — preserved verbatim from the server type union. */
  type: QuestInfo["type"];
  title: string;
  description: string;
  /** Item name (literal, server text). Absent for `talk` quests. */
  itemName: string | null;
  /** Target character id (for deliver / talk). Absent for `fetch`. */
  targetId: string | null;
  /** Gold reward as returned by the server. null when absent or 0. */
  rewardGold: number | null;
  serverStatus: QuestServerStatus;
  presentationState: QuestPresentationState;
  /** A short objective line in the form "<verb> <noun>". Type-translated; the
   * dynamic noun is the literal server string and is NOT translated. */
  objectiveText: string;
  /** Set when the UI has *real* progress data to show. Otherwise null — no fake
   * "0/3" placeholders. The current server quest model has no quantity field,
   * so this is reserved for a future server addition. */
  progressText: string | null;
  completionHint: QuestCompletionHint;
}

/** A snapshot derived once per quests-query result, used by selectors. */
export interface QuestViewSnapshot {
  controlledCharacterId: string;
  quests: QuestViewModel[];
  byId: Map<string, QuestViewModel>;
  byGiver: Map<string, QuestViewModel[]>;
}
