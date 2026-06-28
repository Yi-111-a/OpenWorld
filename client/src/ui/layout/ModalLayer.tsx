import type { HudLegacyActions } from "./hud-legacy-actions";

// Hosts HUD-owned modals/drawers (e.g. SystemMenu). Legacy business windows
// (WorldMap/QuestPanel/Timeline/God/Sandbox) are still launched via
// legacyActions and rendered by AppContent. Filled in Part 8.
export function ModalLayer(_props: { legacyActions: HudLegacyActions }) {
  return null;
}
