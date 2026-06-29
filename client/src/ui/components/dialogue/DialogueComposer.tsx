import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDialogueSession } from "../../dialogue/DialogueSessionProvider";
import "./DialogueComposer.css";

// Free-chat composer (WX-MOVE-REQ-007). Rendered at the bottom of the active
// player DialogueBox: a parchment text field + send + "end conversation". The
// player types, presses Enter (Shift+Enter = newline) → say() emits the bus
// intent (WorldScene owns the API). While the NPC's reply is in flight the input
// is disabled and shows "they're thinking…"; when the reply turn arrives (the
// session's turn count grows) the field clears, re-focuses, ready for the next
// line. Background is pure CSS (parchment + wood) — no baked image frames.
//
// Esc handling is owned by the unified arbiter (useGameShortcuts), not here:
// first Esc blurs this input, a second (unfocused) Esc ends the conversation —
// so this component never registers its own global key listener (§redline).

/** Mirrors the server-side player message cap (trim + ≤500). */
const MAX_MESSAGE_LENGTH = 500;

export function DialogueComposer() {
  const { t } = useTranslation();
  const { session, say, end } = useDialogueSession();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const turnCount = session?.turns.length ?? 0;
  // Turn count captured at the moment we sent — the reply has arrived once the
  // session has grown beyond it (say() round-trips [playerTurn, npcTurn]).
  const sentAtCount = useRef(0);

  // Auto-focus when the chat becomes ready so the player can type immediately.
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Reply arrived → re-enable + clear + refocus.
  useEffect(() => {
    if (sending && turnCount > sentAtCount.current) {
      setSending(false);
      setText("");
      const el = inputRef.current;
      if (el) {
        el.scrollTop = el.scrollHeight;
        el.focus();
      }
    }
  }, [turnCount, sending]);

  const submit = useCallback(() => {
    const message = text.trim();
    if (sending || message.length === 0) return;
    sentAtCount.current = turnCount;
    setSending(true);
    say(message);
  }, [text, sending, say, turnCount]);

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      // Enter sends; Shift+Enter inserts a newline. Esc is handled by the arbiter
      // (blur first), so we deliberately do not touch it here.
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        submit();
      }
    },
    [submit],
  );

  if (!session) return null;
  const canSend = !sending && text.trim().length > 0;

  return (
    <div className="wx-dlg-composer" data-testid="dialogue-composer">
      <textarea
        ref={inputRef}
        className="wx-dlg-composer__input"
        data-testid="dialogue-input"
        value={text}
        rows={2}
        disabled={sending}
        placeholder={sending ? t("ui.dialogue.thinking") : t("ui.dialogue.placeholder")}
        aria-label={t("ui.dialogue.placeholder")}
        onChange={(e) => setText(e.target.value.slice(0, MAX_MESSAGE_LENGTH))}
        onKeyDown={onKeyDown}
      />
      <div className="wx-dlg-composer__actions">
        {sending && (
          <span className="wx-dlg-composer__thinking" data-testid="dialogue-thinking">
            {t("ui.dialogue.thinking")}
          </span>
        )}
        <button
          type="button"
          className="wx-dlg-composer__send"
          data-testid="dialogue-send"
          disabled={!canSend}
          onClick={submit}
        >
          {t("ui.dialogue.send")}
        </button>
        <button
          type="button"
          className="wx-dlg-composer__end"
          data-testid="dialogue-end"
          onClick={() => end()}
        >
          {t("ui.dialogue.end")}
        </button>
      </div>
    </div>
  );
}
