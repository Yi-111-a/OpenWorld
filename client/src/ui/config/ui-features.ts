// Feature flags for the HUD redesign migration.
//
// `redesignedPersistentHud` decides whether the new persistent exploration HUD
// (GameUiRoot) is mounted instead of the legacy persistent panels. It is a
// compile-time default, NOT an unguarded window global. In DEV a localStorage
// override allows side-by-side regression comparison.

export const uiFeatures = {
  redesignedPersistentHud: true,
} as const;

const DEV_OVERRIDE_KEY = "worldx.ui.redesignedHud.v1";

/** Resolve whether the redesigned persistent HUD should be used. */
export function isRedesignedHudEnabled(): boolean {
  if (import.meta.env.DEV) {
    try {
      const v = localStorage.getItem(DEV_OVERRIDE_KEY);
      if (v === "0") return false;
      if (v === "1") return true;
    } catch {
      /* localStorage unavailable — fall through to default */
    }
  }
  return uiFeatures.redesignedPersistentHud;
}
