import { useTranslation } from "react-i18next";
import { PixelModal, PixelButton, UiIcon, useToast } from "../primitives";
import type { SemanticIconName } from "../../theme/icon-semantic-map";
import { useHudUiActions, useHudUiState } from "../../state/HudUiProvider";
import { useHudLegacyActions } from "../../hooks/useHudLegacyActions";
import { useInteractionUiActions } from "../../state/InteractionUiProvider";
import { isRedesignedQuestJournalEnabled } from "../../config/ui-features";

interface Entry {
  key: string;
  icon: SemanticIconName;
  labelKey: string;
  run: () => void;
  devOnly?: boolean;
}

/**
 * Low-frequency entry menu. It opens EXISTING legacy windows via the legacy
 * action bridge (or HUD UI state for the event drawer). It does not reimplement
 * any of those windows.
 */
export function SystemMenu() {
  const { t } = useTranslation();
  const { systemMenuOpen } = useHudUiState();
  const { setSystemMenu, toggleEventFeed } = useHudUiActions();
  const legacy = useHudLegacyActions();
  const interaction = useInteractionUiActions();
  const { toast } = useToast();
  const close = () => setSystemMenu(false);
  const openQuests = () => {
    if (isRedesignedQuestJournalEnabled()) interaction.openQuestJournal();
    else legacy.openQuestPanel();
  };

  const entries: Entry[] = [
    { key: "world-library", icon: "swap", labelKey: "ui.system.worldLibrary", run: () => { legacy.openWorldLibrary(); close(); } },
    { key: "world-map", icon: "worldMap", labelKey: "ui.system.worldMap", run: () => { legacy.openWorldMap(); close(); } },
    { key: "quests", icon: "quest", labelKey: "ui.hud.quests", run: () => { openQuests(); close(); } },
    { key: "events", icon: "scroll", labelKey: "ui.hud.events", run: () => { toggleEventFeed(); close(); } },
    { key: "timeline", icon: "timeline", labelKey: "ui.system.timeline", run: () => { legacy.openTimeline(); close(); } },
    { key: "god", icon: "godMode", labelKey: "ui.system.godMode", run: () => { legacy.openGodMode(); close(); } },
    { key: "sandbox", icon: "dialogue", labelKey: "ui.system.sandboxChat", run: () => { legacy.openSandboxChat(); close(); } },
    { key: "relationships", icon: "heart", labelKey: "ui.system.relationshipGraph", run: () => { legacy.openRelationshipGraph?.(); close(); } },
    { key: "settings", icon: "settings", labelKey: "ui.system.settings", run: () => { toast({ variant: "info", title: t("ui.system.settings"), description: t("ui.hud.comingLater") }); } },
    { key: "dev", icon: "debug", labelKey: "ui.system.developerTools", devOnly: true, run: () => { legacy.openDebugTools(); close(); } },
  ];

  return (
    <PixelModal
      open={systemMenuOpen}
      onClose={close}
      size="sm"
      title={t("ui.hud.systemMenu")}
    >
      <div className="wx-col" style={{ gap: "var(--wx-space-2)" }}>
        {entries
          .filter((e) => !e.devOnly || import.meta.env.DEV)
          .map((e) => (
            <PixelButton
              key={e.key}
              variant="secondary"
              fullWidth
              icon={<UiIcon name={e.icon} decorative size="sm" />}
              iconPosition="left"
              onClick={e.run}
              style={{ justifyContent: "flex-start" }}
            >
              {t(e.labelKey)}
            </PixelButton>
          ))}
      </div>
    </PixelModal>
  );
}
