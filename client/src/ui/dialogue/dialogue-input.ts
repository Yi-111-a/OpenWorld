import { createContext, useContext, useEffect, useRef, type ReactNode, createElement } from "react";

// Bridge so the ONE existing keyboard arbiter (useGameShortcuts) can drive the
// DialogueBox without a second global listener (Phase 4 §18). The DialogueBox
// registers imperative handlers into a shared ref; the arbiter reads the ref
// when the interaction mode is dialogue.

export interface DialogueInputHandlers {
  /** Enter / Space / click on the box: complete typewriter, advance, or confirm
   * the focused option. */
  primaryAction: () => void;
  /** Number keys 1–9. */
  chooseDigit: (n: number) => void;
  /** Arrow up/down: move option focus. */
  move: (dir: "up" | "down") => void;
  /** Esc: close / leave the dialogue (when allowed). */
  requestClose: () => void;
}

type HandlersRef = { current: DialogueInputHandlers | null };

const DialogueInputContext = createContext<HandlersRef | null>(null);

export function DialogueInputProvider({ children }: { children: ReactNode }) {
  const ref = useRef<DialogueInputHandlers | null>(null);
  return createElement(DialogueInputContext.Provider, { value: ref }, children);
}

/** Register the active box's handlers (kept fresh via the box's own refs). */
export function useRegisterDialogueInput(handlers: DialogueInputHandlers): void {
  const ref = useContext(DialogueInputContext);
  useEffect(() => {
    if (!ref) return;
    ref.current = handlers;
    return () => {
      if (ref.current === handlers) ref.current = null;
    };
  }, [ref, handlers]);
}

/** Read the current dialogue handlers (used by the arbiter). Null when none. */
export function useDialogueInputRef(): HandlersRef | null {
  return useContext(DialogueInputContext);
}
