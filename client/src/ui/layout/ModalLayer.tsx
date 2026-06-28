import { SystemMenu } from "../components/system/SystemMenu";
import { useInteractionUiState } from "../state/InteractionUiProvider";
import { ShopWindow } from "../components/shop/ShopWindow";

// Hosts HUD-owned modals/drawers + the blocking shop/quest overlays. Legacy
// business windows (WorldMap/Timeline/God/Sandbox) are still launched via
// useHudLegacyActions() and rendered by AppContent. The ShopWindow is mounted
// ONLY while the interaction mode is `shop`, so its lifetime == the shop being
// open (it owns the world-pause lease for exactly that span).
export function ModalLayer() {
  const { mode, activeVendorId } = useInteractionUiState();
  return (
    <>
      <SystemMenu />
      {mode === "shop" && activeVendorId ? <ShopWindow vendorId={activeVendorId} /> : null}
    </>
  );
}
