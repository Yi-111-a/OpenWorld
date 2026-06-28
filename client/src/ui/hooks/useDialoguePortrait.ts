import { useMemo } from "react";
import type { SpriteRegion } from "../components/primitives/PortraitFrame";
import { characterPortraitSprite } from "../utils/character-portrait";

// Resolve a dialogue speaker's portrait (Phase 4). Priority: explicit payload
// portrait URL → (characters Query portrait, none today) → Phase 2 sprite crop →
// fallback (null → component shows a generic icon). Memoized per id so switching
// turns does not rebuild anything; a missing sheet falls back via PortraitFrame's
// own probe, so layout never breaks.

export interface DialoguePortraitResult {
  sprite: SpriteRegion | null;
  src: string | null;
}

export function useDialoguePortrait(
  characterId: string | null,
  payloadPortrait?: string | null,
): DialoguePortraitResult {
  return useMemo<DialoguePortraitResult>(() => {
    if (payloadPortrait) return { sprite: null, src: payloadPortrait };
    if (characterId) return { sprite: characterPortraitSprite(characterId), src: null };
    return { sprite: null, src: null };
  }, [characterId, payloadPortrait]);
}
