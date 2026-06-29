// Derive UI presentation state from REAL quest data (Phase 6).
//
// Server status is always authoritative. The "ready_to_complete" presentation
// state is a UI-only hint computed from the inventory snapshot; the server is
// the only authority for completion. When the inventory is unavailable, the
// hint stays `unknown` and the quest renders as plain in_progress.

import type {
  InventoryInfo,
  InventoryItemInfo,
  QuestInfo,
} from "../../types/api";
import type {
  QuestCompletionHint,
  QuestPresentationState,
  QuestServerStatus,
} from "./quest-types";

export interface DerivedInputs {
  /** May be undefined while loading or after an error — treat as `unknown`. */
  inventory: InventoryInfo | null | undefined;
}

const UNKNOWN: QuestCompletionHint = { state: "unknown" };

export function completionHintFor(
  quest: Pick<QuestInfo, "type" | "itemName" | "status">,
  deps: DerivedInputs,
): QuestCompletionHint {
  if (quest.status !== "accepted") return UNKNOWN;
  switch (quest.type) {
    case "fetch":
    case "deliver": {
      if (!quest.itemName) return UNKNOWN;
      const inv = deps.inventory;
      if (!inv || !Array.isArray(inv.items)) return UNKNOWN;
      const owns = inv.items.some(
        (it: InventoryItemInfo) => it.name === quest.itemName && it.qty > 0,
      );
      // Deliver also needs the courier to be near targetId; only the server can
      // confirm that. So "possibly_ready" is the strongest we ever say.
      return owns
        ? { state: "possibly_ready", reasonKey: "ui.quest.possiblyReady" }
        : { state: "not_ready" };
    }
    case "talk":
    default:
      // Whether the receiver has dialogued with `targetId` is server-only.
      return UNKNOWN;
  }
}

export function presentationStateFor(
  serverStatus: QuestServerStatus,
  hint: QuestCompletionHint,
): QuestPresentationState {
  switch (serverStatus) {
    case "offered":
      return "offered";
    case "completed":
    case "failed":
      // `failed` is rare and terminal — present as completed (read-only) so the
      // journal does not pretend a fresh action is possible.
      return "completed";
    case "accepted":
      return hint.state === "possibly_ready" ? "ready_to_complete" : "in_progress";
    default:
      return "in_progress";
  }
}
