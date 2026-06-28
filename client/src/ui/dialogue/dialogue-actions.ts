// Dialogue action contract (Phase 4). Defines what a dialogue option can do and
// how options are derived from REAL session context — never fabricated. The
// concrete executor (bridging open_shop / quest APIs) is DialogueActionAdapter
// (Phase 4B); this file holds the types + the pure option builder + support
// checks so they can be unit-tested without React.

import type {
  DialogueAction,
  DialogueOption,
  DialogueSession,
} from "./dialogue-types";

export interface DialogueActionResult {
  ok: boolean;
  /** Close the session after this action (e.g. open_shop, close, leave). */
  closeSession?: boolean;
  /** i18n key for an error toast on failure. */
  errorKey?: string;
}

export interface DialogueActionExecutor {
  execute(action: DialogueAction): Promise<DialogueActionResult>;
}

export type Translate = (key: string) => string;

/** Which actions this build can actually carry out. accept/complete quest stay
 * unsupported until Phase 6; attack stays out of normal dialogue (later phase). */
export function isActionSupported(
  action: DialogueAction,
  caps: { canOpenShop: boolean; canAcceptQuest: boolean },
): boolean {
  switch (action.type) {
    case "continue":
    case "close":
      return true;
    case "open_shop":
      return caps.canOpenShop;
    case "show_quest_offer":
      return true; // read-only summary
    case "accept_quest":
    case "complete_quest":
      return caps.canAcceptQuest;
    case "attack":
      return false;
    case "custom":
      return false;
    default:
      return false;
  }
}

/**
 * Derive transitional options from real session context. Only emits an option
 * when the backing data exists (a real vendor / quest); ordinary conversations
 * get NO fabricated choices (the box's built-in continue/close handles them).
 */
export function buildContextOptions(
  session: DialogueSession,
  t: Translate,
  caps: { canOpenShop: boolean; canAcceptQuest: boolean },
): DialogueOption[] {
  const ctx = session.context;

  if (session.kind === "merchant_intro" && ctx?.vendorId) {
    return [
      {
        id: "open_shop",
        label: t("ui.dialogue.openShop"),
        enabled: caps.canOpenShop,
        action: { type: "open_shop", npcId: ctx.vendorId },
      },
      { id: "leave", label: t("ui.dialogue.leave"), enabled: true, action: { type: "close" } },
    ];
  }

  if (session.kind === "quest_offer" && ctx?.questId) {
    return [
      {
        id: "accept_quest",
        label: t("ui.dialogue.acceptQuest"),
        enabled: caps.canAcceptQuest,
        action: { type: "accept_quest", questId: ctx.questId },
      },
      { id: "decline", label: t("ui.dialogue.declineQuest"), enabled: true, action: { type: "close" } },
    ];
  }

  // Ordinary player/story dialogue: no synthetic options.
  return [];
}
