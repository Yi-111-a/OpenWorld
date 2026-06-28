import type { HudLegacyActions } from "./hud-legacy-actions";

// Top system surfaces: the event drawer and (via GameUiRoot) the toast
// viewport. Filled in Part 7/8. Toasts already render through ToastViewport in
// GameUiRoot, so this can stay minimal for now.
export function SystemLayer(_props: { legacyActions: HudLegacyActions }) {
  return null;
}
