import { useCallback, useState } from "react";
import { useControlledCharacterId } from "./useControlledCharacter";

// Persisted tutorial state. Phase 2 implements first-show + manual dismiss +
// possession-aware copy. A settings-page reset is intentionally left to a later
// phase. The copy itself (rendered by TutorialHint) must NOT claim F works.

const KEY = "worldx.ui.tutorial.v1";

function readDismissed(): boolean {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return false;
    return JSON.parse(raw)?.dismissed === true;
  } catch {
    return false;
  }
}

export interface TutorialProgress {
  dismissed: boolean;
  hasControlledCharacter: boolean;
  dismiss: () => void;
}

export function useTutorialProgress(): TutorialProgress {
  const controlledId = useControlledCharacterId();
  const [dismissed, setDismissed] = useState<boolean>(readDismissed);

  const dismiss = useCallback(() => {
    setDismissed(true);
    try {
      localStorage.setItem(KEY, JSON.stringify({ dismissed: true }));
    } catch {
      /* ignore persistence failure */
    }
  }, []);

  return {
    dismissed,
    hasControlledCharacter: controlledId != null,
    dismiss,
  };
}
