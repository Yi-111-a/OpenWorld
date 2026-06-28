import { SystemMenu } from "../components/system/SystemMenu";

// Hosts HUD-owned modals/drawers. Legacy business windows (WorldMap/QuestPanel/
// Timeline/God/Sandbox) are still launched via useHudLegacyActions() and
// rendered by AppContent.
export function ModalLayer() {
  return <SystemMenu />;
}
