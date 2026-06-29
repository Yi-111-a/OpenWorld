import { SystemMenu } from "../components/system/SystemMenu";
import { useInteractionUiState } from "../state/InteractionUiProvider";
import { ShopWindow } from "../components/shop/ShopWindow";
import { QuestJournal } from "../components/quests/QuestJournal";
import { isRedesignedQuestJournalEnabled } from "../config/ui-features";

// Hosts HUD-owned modals/drawers + the blocking shop/quest overlays. Legacy
// business windows (WorldMap/Timeline/God/Sandbox) are still launched via
// useHudLegacyActions() and rendered by AppContent. The ShopWindow / QuestJournal
// are mounted ONLY while the matching interaction mode is active, so their
// lifetime equals "overlay open" and each owns the world-pause lease for
// exactly that span.
export function ModalLayer() {
  const { mode, activeVendorId } = useInteractionUiState();
  const showQuestJournal = mode === "quest_journal" && isRedesignedQuestJournalEnabled();
  return (
    <>
      <SystemMenu />
      {mode === "shop" && activeVendorId ? <ShopWindow vendorId={activeVendorId} /> : null}
      {showQuestJournal ? <QuestJournal /> : null}
    </>
  );
}
