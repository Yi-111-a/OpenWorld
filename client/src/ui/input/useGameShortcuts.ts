import { useEffect, useRef } from "react";
import { useHudUiState, useHudUiActions } from "../state/HudUiProvider";
import {
  useInteractionUiState,
  useInteractionUiActions,
} from "../state/InteractionUiProvider";
import { useHudLegacyActions } from "../hooks/useHudLegacyActions";
import { isRedesignedQuestJournalEnabled } from "../config/ui-features";
import { MOVEMENT_KEYS, SHORTCUT_KEYS } from "./input-context";
import {
  isEditableTarget,
  isModalInteractionActive,
  normalizeKey,
} from "./input-guards";
import { resolveEffectiveMode, resolveShortcut } from "./shortcut-priority";
import { useDialogueInputRef } from "../dialogue/dialogue-input";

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
  const dialogueRef = useDialogueInputRef();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const key = normalizeKey(e.key);
      const editable = isEditableTarget(e.target);
      const inDialogue = modeRef.current === "legacy_dialogue";

      // (1a) Free-chat composer focused (WX-MOVE-REQ-007): two-stage Esc. The
      //      FIRST Esc blurs the input (back to browse mode) — the arbiter owns
      //      it because this capture-phase listener runs before the input's own
      //      handlers. A SECOND (now-unfocused) Esc falls through to the dialogue
      //      branch below → requestClose → end(). Typing/Enter are left alone so
      //      the composer handles them; WASD stays withheld by the guard in (2).
      if (inDialogue && editable && key === "escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        const el = e.target as HTMLElement | null;
        if (el && typeof el.blur === "function") el.blur();
        return;
      }

      // (1) Dialogue mode owns its keys via the SAME arbiter (no second global
      //     listener, §18): arrows = option focus, Enter/Space = advance,
      //     digits = pick option, Esc = close. WASD and F/Q/E are swallowed so
      //     the player can't walk away / re-interact / navigate mid-conversation.
      const h = dialogueRef?.current ?? null;
      if (inDialogue && !editable && h) {
        if (key === "arrowup") {
          e.preventDefault();
          e.stopImmediatePropagation();
          h.move("up");
          return;
        }
        if (key === "arrowdown") {
          e.preventDefault();
          e.stopImmediatePropagation();
          h.move("down");
          return;
        }
        if (key === "enter" || key === " " || key === "spacebar") {
          e.preventDefault();
          e.stopImmediatePropagation();
          h.primaryAction();
          return;
        }
        if (/^[1-9]$/.test(key)) {
          e.preventDefault();
          e.stopImmediatePropagation();
          h.chooseDigit(Number(key));
          return;
        }
        if (key === "escape") {
          e.stopImmediatePropagation();
          h.requestClose();
          return;
        }
        if (MOVEMENT_KEYS.has(key) || key === "f" || key === "q" || key === "e") {
          e.stopImmediatePropagation();
          return;
        }
        return;
      }

      // (1b) Shop / quest-journal blocking overlays own their keys via the SAME
      //      arbiter. Esc closes (and Q closes the journal); all world keys
      //      (WASD/F/Q/E) are swallowed so the controlled character can't walk or
      //      re-interact while the overlay is up. Arrow/Enter navigation is
      //      handled inside the focused overlay React tree, not globally.
      const m = modeRef.current;
      if ((m === "shop" || m === "quest_journal") && !editable) {
        if (key === "escape") {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (m === "shop") fns.current.interactionActions.closeShop();
          else fns.current.interactionActions.closeQuestJournal();
          return;
        }
        if (m === "quest_journal" && key === "q") {
          e.preventDefault();
          e.stopImmediatePropagation();
          fns.current.interactionActions.closeQuestJournal();
          return;
        }
        if (MOVEMENT_KEYS.has(key) || key === "f" || key === "q" || key === "e") {
          e.stopImmediatePropagation();
          return;
        }
        return;
      }

      // (2) Movement keys → keep them out of Phaser while typing.
      if (MOVEMENT_KEYS.has(key)) {
        if (editable) e.stopImmediatePropagation();
        return;
      }

      // (3) HUD shortcuts.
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
          // Phase 6: route Q to the redesigned QuestJournal overlay (which the
          // arbiter's quest_journal mode-branch already swallows a second Q to
          // close). Legacy fallback when the feature is disabled.
          if (isRedesignedQuestJournalEnabled()) ia.openQuestJournal();
          else lg.openQuestPanel();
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
