import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { worldxWoodAssets } from "../../theme/worldx-wood-assets";
import { NineSliceFrame } from "../primitives/NineSliceFrame";
import { useDialogueSession } from "../../dialogue/DialogueSessionProvider";
import { useInteractionUiState } from "../../state/InteractionUiProvider";
import {
  currentSpeaker,
  currentTurn,
} from "../../dialogue/dialogue-session-controller";
import {
  useRegisterDialogueInput,
  type DialogueInputHandlers,
} from "../../dialogue/dialogue-input";
import { readDialogueTextSpeed } from "../../dialogue/dialogue-settings";
import type { DialogueAction, DialogueKind, DialogueOption } from "../../dialogue/dialogue-types";
import type { DialogueActionResult } from "../../dialogue/dialogue-actions";
import { useTypewriter } from "./useTypewriter";
import { DialoguePortrait } from "./DialoguePortrait";
import { DialogueNamePlaque } from "./DialogueNamePlaque";
import { DialogueText } from "./DialogueText";
import { DialogueOptions } from "./DialogueOptions";
import { DialogueContinueIndicator } from "./DialogueContinueIndicator";
import { DialogueParticipantStrip } from "./DialogueParticipantStrip";
import "./DialogueBox.css";

// A plain large wood panel — NOT the composite dialogue-frame, whose baked-in
// slots left empty bands. Border art only; the parchment interior + layout are
// CSS so short lines stay compact and empty option rows vanish entirely.
const FRAME = worldxWoodAssets.panels.panelLargeHorizontal;

type Backdrop = "none" | "subtle" | "dim";
const BACKDROP: Record<DialogueKind, Backdrop> = {
  player_active: "subtle",
  story: "dim",
  quest_offer: "subtle",
  quest_complete: "subtle",
  merchant_intro: "subtle",
  combat_intro: "subtle",
  npc_ambient: "none",
  system: "none",
};

export interface DialogueBoxProps {
  /** Executes non-trivial actions (open_shop / quest). Defaults to closing. */
  onAction?: (action: DialogueAction) => Promise<DialogueActionResult>;
}

/** The one wood DialogueBox for active player/story/quest/merchant dialogue. */
export function DialogueBox({ onAction }: DialogueBoxProps) {
  const { t } = useTranslation();
  const { session, advance, close } = useDialogueSession();
  const { mode } = useInteractionUiState();
  // Never render the box behind a shop / quest-journal overlay: the dialogue
  // session may still be finalising (close animation) when we hand off to the
  // shop, and the two must never be on screen together.
  const overlayTookOver = mode === "shop" || mode === "quest_journal";

  const reducedMotion = useMemo(
    () =>
      typeof window !== "undefined" &&
      !!window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    [],
  );
  const speed = useMemo(() => readDialogueTextSpeed(), []);

  // "opening" = the pending placeholder shown the instant F is pressed, before
  // the server line streams in. Show the NPC name + a "starting…" line.
  const opening = session?.status === "opening" && (session?.turns.length ?? 0) === 0;
  const turn = currentTurn(session);
  const fallbackSpeaker =
    opening && session
      ? session.participants.find((p) => p.characterId === session.targetId) ??
        session.participants[0] ??
        null
      : null;
  const speaker = currentSpeaker(session) ?? fallbackSpeaker;
  const openingText = t("ui.dialogue.loading");
  const tw = useTypewriter(turn?.text ?? (opening ? openingText : ""), { speed, reducedMotion });

  const options = useMemo<DialogueOption[]>(() => session?.options ?? [], [session]);
  const showOptions = session?.status === "awaiting_choice" && options.length > 0;

  const [focusIndex, setFocusIndex] = useState(0);
  const [pendingId, setPendingId] = useState<string | null>(null);
  useEffect(() => {
    setFocusIndex(0);
  }, [session?.id, showOptions]);

  const executeOption = useCallback(
    async (opt: DialogueOption) => {
      if (!opt.enabled || pendingId) return;
      const action = opt.action;
      if (action.type === "continue") {
        advance();
        return;
      }
      if (action.type === "close") {
        close();
        return;
      }
      setPendingId(opt.id);
      try {
        const res = onAction ? await onAction(action) : { ok: false, closeSession: true };
        if (res.closeSession) close();
      } finally {
        setPendingId(null);
      }
    },
    [advance, close, onAction, pendingId],
  );

  // ── Imperative handlers driven by the unified arbiter ────────────────────
  const primaryAction = useCallback(() => {
    if (!session) return;
    if (!tw.isComplete) {
      tw.complete();
      return;
    }
    if (showOptions) {
      const opt = options[focusIndex];
      if (opt) void executeOption(opt);
      return;
    }
    advance();
  }, [session, tw, showOptions, options, focusIndex, executeOption, advance]);

  const chooseDigit = useCallback(
    (n: number) => {
      if (!showOptions) return;
      const opt = options[n - 1];
      if (opt && opt.enabled) void executeOption(opt);
    },
    [showOptions, options, executeOption],
  );

  const move = useCallback(
    (dir: "up" | "down") => {
      if (!showOptions || options.length === 0) return;
      setFocusIndex((i) => {
        const len = options.length;
        return dir === "up" ? (i - 1 + len) % len : (i + 1) % len;
      });
    },
    [showOptions, options.length],
  );

  const requestClose = useCallback(() => {
    close();
  }, [close]);

  // Register stable handlers that read the latest closures via a ref.
  const latest = useRef({ primaryAction, chooseDigit, move, requestClose });
  latest.current = { primaryAction, chooseDigit, move, requestClose };
  const handlers = useMemo<DialogueInputHandlers>(
    () => ({
      primaryAction: () => latest.current.primaryAction(),
      chooseDigit: (n) => latest.current.chooseDigit(n),
      move: (d) => latest.current.move(d),
      requestClose: () => latest.current.requestClose(),
    }),
    [],
  );
  useRegisterDialogueInput(handlers);

  if (!session || overlayTookOver) return null;

  const backdrop = BACKDROP[session.kind] ?? "subtle";
  const closing = session.status === "completing" || session.status === "closed" || session.status === "error";
  const speakerName = speaker?.name?.trim() || t("ui.dialogue.speakerUnknown");
  const continueVisible = tw.isComplete && !showOptions && turn != null;

  return (
    <div
      className="wx-dlg-root"
      data-backdrop={backdrop}
      data-closing={closing || undefined}
      data-testid="dialogue-box"
    >
      {/* Backdrop also intercepts map clicks so the world is not interactable. */}
      <div className="wx-dlg-backdrop" aria-hidden="true" />

      <div
        className="wx-dlg-box"
        role="dialog"
        aria-label={speakerName}
        data-kind={session.kind}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Portrait + name + (multi-speaker) strip read as ONE unit, top-aligned
            with the text — the name plaque sits UNDER the portrait, not hung on
            the frame's top edge. */}
        <div className="wx-dlg-portrait-col">
          <DialoguePortrait characterId={speaker?.characterId ?? null} name={speakerName} portraitUrl={speaker?.portraitUrl} />
          <DialogueNamePlaque name={speakerName} />
          <DialogueParticipantStrip participants={session.participants} currentSpeakerId={speaker?.characterId ?? null} />
        </div>

        <NineSliceFrame asset={FRAME} fallbackVariant="paper" className="wx-dlg-frame" contentPadding={18}>
          <div className="wx-dlg-content">
            <button
              type="button"
              className="wx-dlg-text-area"
              data-testid="dialogue-advance"
              aria-label={t("ui.dialogue.continue")}
              onClick={() => primaryAction()}
            >
              <DialogueText shown={tw.shown} typing={!tw.isComplete} />
              <DialogueContinueIndicator visible={continueVisible} />
            </button>

            {/* Options are rendered ONLY when present — no reserved empty row. */}
            {showOptions && (
              <DialogueOptions
                options={options}
                focusIndex={focusIndex}
                pendingId={pendingId}
                onFocus={setFocusIndex}
                onChoose={(opt) => void executeOption(opt)}
              />
            )}

            {/* No web-style top-right ×. A low-key text button is the only mouse
                close for ordinary dialogue (Enter/Space/click/Esc also work). */}
            <div className="wx-dlg-footer">
              <button
                type="button"
                className="wx-dlg-end"
                data-testid="dialogue-close"
                onClick={() => close()}
              >
                {t("ui.dialogue.close")}
              </button>
            </div>
          </div>
        </NineSliceFrame>
      </div>
    </div>
  );
}
