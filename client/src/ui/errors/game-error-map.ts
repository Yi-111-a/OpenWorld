// Maps interaction failure codes → friendly i18n keys (Phase 3). Server errors
// are surfaced by code where available; unknown codes fall back to a generic
// message and are logged (dev only) without leaking raw payloads/stacks to the
// user.

export type GameErrorCode =
  | "not_controlled"
  | "invalid_target"
  | "same_character"
  | "too_far"
  | "different_map"
  | "character_not_found"
  | "target_unavailable"
  | "dialogue_busy"
  | "low_reputation"
  | "defeated"
  | "network_error"
  | "missing_position"
  | "no_target"
  | "unknown";

const CODE_TO_KEY: Record<GameErrorCode, string> = {
  not_controlled: "ui.interaction.noControlledCharacter",
  invalid_target: "ui.interaction.targetUnavailable",
  same_character: "ui.interaction.sameCharacter",
  too_far: "ui.interaction.tooFar",
  different_map: "ui.interaction.differentMap",
  character_not_found: "ui.interaction.targetUnavailable",
  target_unavailable: "ui.interaction.targetUnavailable",
  dialogue_busy: "ui.interaction.dialogueBusy",
  low_reputation: "ui.interaction.targetUnavailable",
  defeated: "ui.interaction.targetUnavailable",
  network_error: "ui.interaction.dialogueFailed",
  missing_position: "ui.interaction.tooFar",
  no_target: "ui.interaction.noTarget",
  unknown: "ui.interaction.dialogueFailed",
};

const KNOWN = new Set(Object.keys(CODE_TO_KEY));

/** Normalise an arbitrary error code/string into a known GameErrorCode. */
export function normalizeGameErrorCode(code: string | null | undefined): GameErrorCode {
  if (code && KNOWN.has(code)) return code as GameErrorCode;
  return "unknown";
}

/** Resolve an i18n key for a (possibly unknown) error code. Logs unknown codes
 * in dev so they can be added later, without showing them to the player. */
export function gameErrorMessageKey(code: string | null | undefined): string {
  const normalized = normalizeGameErrorCode(code);
  if (normalized === "unknown" && code && import.meta.env?.DEV) {
    console.warn(`[game-error-map] unmapped interaction error code: ${code}`);
  }
  return CODE_TO_KEY[normalized];
}
