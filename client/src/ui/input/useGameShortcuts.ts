import { useEffect, useRef } from "react";
import { useHudUiState, useHudUiActions } from "../state/HudUiProvider";
import {
  useInteractionUiState,
  useInteractionUiActions,
} from "../state/InteractionUiProvider";
import { useHudLegacyActions } from "../hooks/useHudLegacyActions";
import { MOVEMENT_KEYS, SHORTCUT_KEYS } from "./input-context";
import {
  isEditableTarget,
  isModalInteractionActive,
  normalizeKey,
} from "./input-guards";
import { resolveEffectiveMode, resolveShortcut } from "./shortcut-priority";

// THE single, top-level keyboard arbiter for the redesigned HUD (Phase 3).
//
// Registers exactly ONE capture-phase document keydown listener (stable for the
// lifetime of the HUD) instead of letting each component listen independently.
// Two responsibilities:
//   1. Editable-focus guard: while a text field is focused, movement keys
//      (WASD/arrows) are withheld from Phaser via stopImmediatePropagation, so
//      typing never walks the controlled character. Text input itself is never
//      blocked (no preventDefault).
//   2. Shortcut priority: Escape / Q / E / F are resolved against the current
//      interaction mode + open overlays by the pure resolver, and exactly one
//      action runs. Escape is withheld from Phaser so it never releases
//      possession by default; overlays own their own Escape and the arbiter
//      defers to them.
//
// Capture phase + stopImmediatePropagation is the same proven technique the
// existing PixelModal `useOnEscape` uses to pre-empt Phaser's window-level
// keyboard listener — so NO Phaser change is required.

export interface GameShortcutHandlers {
  /** Invoked on a resolved F-interaction. The handler owns target selection,
   * proximity checks and request dispatch (Phase 3B). */
  onInteract: () => void;
}

export function useGameShortcuts({ onInteract }: GameShortcutHandlers): void {
  const interaction = useInteractionUiState();
  const interactionActions = useInteractionUiActions();
  const hud = useHudUiState();
  const hudActions = useHudUiActions();
  const legacy = useHudLegacyActions();

  // Mirror everything the listener reads into refs so the effect can register
  // ONCE and never re-bind (a single stable listener).
  const modeRef = useRef(interaction.mode);
  modeRef.current = interaction.mode;
  const hudRef = useRef(hud);
  hudRef.current = hud;
  const onInteractRef = useRef(onInteract);
  onInteractRef.current = onInteract;
  const fns = useRef({ interactionActions, hudActions, legacy });
  fns.current = { interactionActions, hudActions, legacy };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const key = normalizeKey(e.key);

      // (1) Movement keys while typing → keep them out of Phaser.
      if (MOVEMENT_KEYS.has(key)) {
        if (isEditableTarget(e.target)) e.stopImmediatePropagation();
        return;
      }

      // (2) HUD shortcuts.
      if (!SHORTCUT_KEYS.has(key)) return;

      const editableFocused = isEditableTarget(e.target);
      const overlayActive = isModalInteractionActive();
      const effectiveMode = resolveEffectiveMode(modeRef.current, {
        systemMenuOpen: hudRef.current.systemMenuOpen,
        eventFeedOpen: hudRef.current.eventFeedOpen,
        legacyModalOpen: false,
      });
      const decision = resolveShortcut({ key, effectiveMode, editableFocused, overlayActive });

      if (decision.blockPhaser) e.stopImmediatePropagation();
      if (decision.preventDefault) e.preventDefault();

      const { interactionActions: ia, hudActions: ha, legacy: lg } = fns.current;
      switch (decision.action) {
        case "clearSelection":
          ia.clearCharacterSelection();
          break;
        case "exitDialogue":
          ia.exitLegacyDialogue();
          break;
        case "openQuests":
          lg.openQuestPanel();
          break;
        case "openEvents":
          ha.toggleEventFeed();
          break;
        case "interact":
          onInteractRef.current();
          break;
        default:
          break;
      }
    };

    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, []);
}
