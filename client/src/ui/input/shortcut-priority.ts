// Pure shortcut-priority resolver for the unified input arbitration (Phase 3).
//
// Establishes a single, explicit priority order instead of letting each
// component listen for keydown independently. Given the current interaction
// mode + whether a text field / overlay is active, it decides what a key press
// should do and whether the press must be withheld from Phaser. No DOM, no
// React, no Phaser — fully unit-testable.

/** Interaction modes named in the Phase 3 spec, extended in Phase 5/6 with the
 * blocking shop + quest-journal overlays (one main interaction mode at a time). */
export type InteractionMode =
  | "exploring"
  | "character_selected"
  | "legacy_dialogue"
  | "character_profile"
  | "shop"
  | "quest_journal"
  | "event_feed"
  | "system_menu"
  | "legacy_modal";

/** Interaction modes the InteractionUiProvider itself owns/sets. */
export type OwnedInteractionMode =
  | "exploring"
  | "character_selected"
  | "legacy_dialogue"
  | "character_profile"
  | "shop"
  | "quest_journal";

/** HUD-window flags owned by HudUiProvider (not by interaction state). */
export interface HudWindowFlags {
  systemMenuOpen: boolean;
  eventFeedOpen: boolean;
  legacyModalOpen: boolean;
}

/**
 * Collapse the interaction-owned mode + HUD window flags into the single
 * effective top-of-stack mode. Priority (high→low): system_menu, legacy_modal,
 * event_feed, character_profile, legacy_dialogue, character_selected, exploring.
 */
export function resolveEffectiveMode(
  ownedMode: OwnedInteractionMode,
  hud: HudWindowFlags,
): InteractionMode {
  if (hud.systemMenuOpen) return "system_menu";
  if (hud.legacyModalOpen) return "legacy_modal";
  // Shop / quest journal are blocking overlays the interaction state owns; they
  // sit above event feed + character profile but below the system menu.
  if (ownedMode === "shop") return "shop";
  if (ownedMode === "quest_journal") return "quest_journal";
  if (hud.eventFeedOpen) return "event_feed";
  if (ownedMode === "character_profile") return "character_profile";
  if (ownedMode === "legacy_dialogue") return "legacy_dialogue";
  if (ownedMode === "character_selected") return "character_selected";
  return "exploring";
}

export type ShortcutAction =
  | "none"
  | "clearSelection"
  | "exitDialogue"
  | "openQuests"
  | "openEvents"
  | "interact"
  | "deferToOverlay";

export interface ShortcutDecision {
  action: ShortcutAction;
  /** Withhold this event from Phaser (stopImmediatePropagation). */
  blockPhaser: boolean;
  /** Call event.preventDefault() (e.g. stop browser "find" on F/Q). */
  preventDefault: boolean;
}

const IGNORE: ShortcutDecision = { action: "none", blockPhaser: false, preventDefault: false };

export interface ResolveInput {
  key: string; // lower-cased event.key
  effectiveMode: InteractionMode;
  editableFocused: boolean;
  overlayActive: boolean;
}

const OVERLAY_MODES: ReadonlySet<InteractionMode> = new Set<InteractionMode>([
  "system_menu",
  "event_feed",
  "legacy_modal",
  "character_profile",
  "shop",
  "quest_journal",
]);

/**
 * Decide what a single keydown should do. The arbiter applies exactly one
 * decision and never lets a second layer act on the same press.
 */
export function resolveShortcut(input: ResolveInput): ShortcutDecision {
  const { key, effectiveMode, editableFocused, overlayActive } = input;

  // 1. Highest priority: text input. Never run shortcuts, never block typing
  //    (movement keys are blocked by a separate guard, not here).
  if (editableFocused) return IGNORE;

  const isOverlay = overlayActive || OVERLAY_MODES.has(effectiveMode);

  if (key === "escape") {
    // Overlays (modal/drawer/profile) own Escape via their own capture-phase
    // handler, which also stops Phaser. The arbiter defers.
    if (isOverlay) return { action: "deferToOverlay", blockPhaser: false, preventDefault: false };
    if (effectiveMode === "character_selected")
      return { action: "clearSelection", blockPhaser: true, preventDefault: false };
    if (effectiveMode === "legacy_dialogue")
      return { action: "exitDialogue", blockPhaser: true, preventDefault: false };
    // exploring: nothing to close, but Esc must NOT release possession.
    return { action: "none", blockPhaser: true, preventDefault: false };
  }

  // For the remaining shortcuts, an open overlay swallows them (no HUD nav while
  // a modal/drawer is up).
  if (isOverlay) return IGNORE;

  if (key === "q") return { action: "openQuests", blockPhaser: false, preventDefault: true };
  if (key === "e") return { action: "openEvents", blockPhaser: false, preventDefault: true };
  if (key === "f") {
    // Dialogue in progress: F must not re-fire a request.
    if (effectiveMode === "legacy_dialogue") return IGNORE;
    // Selected or just exploring: attempt an interaction (target chosen by the
    // handler; an invalid/too-far target shows a hint and sends nothing).
    if (effectiveMode === "character_selected" || effectiveMode === "exploring")
      return { action: "interact", blockPhaser: false, preventDefault: true };
    return IGNORE;
  }

  return IGNORE;
}
