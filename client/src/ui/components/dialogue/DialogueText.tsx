// Presentational dialogue body. The typewriter logic lives in useTypewriter
// (owned by DialogueBox so it can decide complete-vs-advance); this renders the
// currently-revealed text as a SINGLE text node plus a caret while typing.

export interface DialogueTextProps {
  shown: string;
  typing: boolean;
}

export function DialogueText({ shown, typing }: DialogueTextProps) {
  return (
    <p className="wx-dlg-text" data-testid="dialogue-text" data-typing={typing || undefined}>
      <span className="wx-dlg-text__body">{shown}</span>
      {typing && <span className="wx-dlg-text__caret" aria-hidden="true" />}
    </p>
  );
}
