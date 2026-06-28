// Feature flags for the HUD redesign migration.
//
// `redesignedPersistentHud` decides whether the new persistent exploration HUD
// (GameUiRoot) is mounted instead of the legacy persistent panels. It is a
// compile-time default, NOT an unguarded window global. In DEV a localStorage
// override allows side-by-side regression comparison.

export const uiFeatures = {
  redesignedPersistentHud: true,
  // Phase 4: the wood DialogueBox replaces the legacy DialoguePanel as the main
  // surface for active player/story dialogue. Ambient NPC dialogue stays on
  // sprite bubbles / EventFeed either way.
  redesignedDialogueBox: true,
} as const;

const DEV_OVERRIDE_KEY = "worldx.ui.redesignedHud.v1";
const DEV_DIALOGUE_OVERRIDE_KEY = "worldx.ui.redesignedDialogue.v1";

function devOverride(key: string): boolean | null {
  if (!import.meta.env.DEV) return null;
  try {
    const v = localStorage.getItem(key);
    if (v === "0") return false;
    if (v === "1") return true;
  } catch {
    /* localStorage unavailable */
  }
  return null;
}

/** Resolve whether the redesigned persistent HUD should be used. */
export function isRedesignedHudEnabled(): boolean {
  const override = devOverride(DEV_OVERRIDE_KEY);
  return override ?? uiFeatures.redesignedPersistentHud;
}

/** Resolve whether the redesigned DialogueBox should be used (vs legacy panel). */
export function isRedesignedDialogueBoxEnabled(): boolean {
  const override = devOverride(DEV_DIALOGUE_OVERRIDE_KEY);
  return override ?? uiFeatures.redesignedDialogueBox;
}
