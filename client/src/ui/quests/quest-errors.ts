// Map real server quest error `code` strings (server/src/api/routes/quests.ts)
// onto i18n keys. The spec uses some aliased names (quest_not_found,
// missing_items, too_far, different_map, wrong_character) — those are
// presentation labels only; the AUTHORITATIVE codes are the bare ones
// (not_found, condition_unmet, cross_map, self_giver). The alias mapping lives
// here so the rest of the UI speaks the spec language without lying about the
// wire shape.
//
// Real codes (verified in source):
//   accept   : not_found | not_offered | cross_map | self_giver | already_completed
//              | low_reputation | not_controlled
//   complete : not_found | not_accepted | cross_map | already_completed
//              | condition_unmet | not_controlled

export function questErrorI18nKey(code?: string): string {
  switch (code) {
    case "not_found":
      return "ui.quest.errors.notFound";
    case "not_offered":
    case "not_accepted":
      return "ui.quest.errors.notAccepted";
    case "already_completed":
      return "ui.quest.errors.alreadyCompleted";
    case "condition_unmet":
      // Spec alias: missing_items / target_unavailable. The server cannot
      // disambiguate; the player-facing message stays generic.
      return "ui.quest.errors.missingItems";
    case "cross_map":
      return "ui.quest.errors.differentMap";
    case "self_giver":
      return "ui.quest.errors.wrongCharacter";
    case "low_reputation":
      return "ui.quest.errors.lowReputation";
    case "not_controlled":
      return "ui.quest.errors.notControlled";
    case "network_error":
      return "ui.quest.errors.network";
    default:
      return "ui.quest.errors.generic";
  }
}

/** Codes that signal the quest is no longer actionable in this session
 * (e.g. it moved, was already taken). The caller can use this to close a
 * lingering dialogue summary, not just toast. */
export function questErrorIsTerminal(code?: string): boolean {
  return (
    code === "not_found" ||
    code === "already_completed" ||
    code === "self_giver" ||
    code === "cross_map"
  );
}
