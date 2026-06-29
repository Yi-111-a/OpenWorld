import { memo } from "react";
import { useTranslation } from "react-i18next";
import { worldxWoodAssets } from "../../theme/worldx-wood-assets";
import {
  NineSliceFrame,
  PixelIconButton,
  PortraitFrame,
  StatBar,
  UiIcon,
  useToast,
} from "../primitives";
import { useControlledCharacterId } from "../../hooks/useControlledCharacter";
import { useHudLegacyActions } from "../../hooks/useHudLegacyActions";
import { useInteractionUiActions } from "../../state/InteractionUiProvider";
import { useCharacterDetail } from "../../queries/character-queries";
import { useNeeds } from "../../queries/needs-queries";
import { useInventory } from "../../queries/inventory-queries";
import { useQuests } from "../../queries/quest-queries";
import { isRedesignedQuestJournalEnabled } from "../../config/ui-features";
import "./hud.css";

const FRAME = worldxWoodAssets.hud.controlledCharacterFrame;

// Character sprite sheets are 1024², frames 170×204 (BootScene). Row 1, col 0
// (y=204) is the front-facing idle. A fixed head-and-shoulders window inside
// that frame gives a clean portrait for every (centred) character.
function portraitSprite(id: string) {
  return {
    url: `/assets/characters/${id}/spritesheet.png`,
    regionX: 31,
    regionY: 228, // 204 (front frame) + 24 (head top)
    regionSize: 107,
    sheetWidth: 1024,
  };
}

/** Bottom-left HUD for the possessed character. Renders only while possessing. */
export const ControlledCharacterHud = memo(function ControlledCharacterHud() {
  const id = useControlledCharacterId();
  if (!id) return null;
  return <Inner id={id} />;
});

function Inner({ id }: { id: string }) {
  const { t } = useTranslation();
  const char = useCharacterDetail(id);
  const needs = useNeeds(id);
  const inv = useInventory(id);
  const quests = useQuests(id);
  const legacy = useHudLegacyActions();
  const interaction = useInteractionUiActions();
  const { toast } = useToast();
  const openJournal = () => {
    if (isRedesignedQuestJournalEnabled()) interaction.openQuestJournal();
    else legacy.openQuestPanel();
  };

  const name = char.isLoading
    ? t("ui.common.loading")
    : char.data?.profile?.name?.trim() || t("ui.hud.noControlledCharacter");
  const occupation = char.data?.profile?.role?.trim();

  const hasOfferedQuest = (quests.data?.quests ?? []).some(
    (q) => q.status === "offered",
  );

  const gold =
    inv.isError ? "—" : inv.isLoading && !inv.data ? "…" : String(inv.data?.gold ?? 0);

  // Independent degradation: needs failing must not hide the rest.
  const needsBroken = needs.isError;

  return (
    <NineSliceFrame asset={FRAME} className="wx-cch" minWidth={240}>
      <div className="wx-cch__head">
        <button
          type="button"
          className="wx-cch__portrait"
          aria-label={name}
          onClick={() => legacy.openCharacterDetail(id)}
        >
          <PortraitFrame
            size="medium"
            sprite={portraitSprite(id)}
            alt={name}
            fallback={<UiIcon name="character" decorative />}
          />
        </button>
        <div className="wx-cch__id">
          <div className="wx-cch__name wx-truncate">{name}</div>
          {occupation ? (
            <div className="wx-cch__occ wx-truncate">{occupation}</div>
          ) : null}
        </div>
      </div>

      <div className="wx-cch__bars">
        <StatBar
          variant="hp"
          label={t("ui.hud.health")}
          icon={<UiIcon name="heart" decorative size="sm" />}
          current={needsBroken ? undefined : needs.data?.hp}
          max={needsBroken ? undefined : needs.data?.max}
          loading={needs.isLoading && !needs.data}
          compact
        />
        <StatBar
          variant="stamina"
          label={t("ui.hud.stamina")}
          icon={<UiIcon name="stamina" decorative size="sm" />}
          current={needsBroken ? undefined : needs.data?.stamina}
          max={needsBroken ? undefined : needs.data?.max}
          loading={needs.isLoading && !needs.data}
          compact
        />
      </div>

      <div className="wx-cch__actions">
        <span className="wx-cch__gold" title={t("ui.hud.gold")}>
          <UiIcon name="coin" decorative size="sm" />
          <span>{gold}</span>
        </span>
        <PixelIconButton
          size="sm"
          variant="ghost"
          aria-label={t("ui.hud.inventory")}
          tooltip={t("ui.hud.inventory")}
          icon={<UiIcon name="inventory" decorative size="sm" />}
          onClick={() =>
            toast({
              variant: "info",
              title: t("ui.hud.inventory"),
              description: t("ui.hud.comingLater"),
            })
          }
        />
        <span className="wx-cch__badge-wrap">
          <PixelIconButton
            size="sm"
            variant="ghost"
            aria-label={t("ui.hud.quests")}
            tooltip={t("ui.hud.quests")}
            icon={<UiIcon name="quest" decorative size="sm" />}
            onClick={openJournal}
          />
          {hasOfferedQuest ? (
            <span className="wx-cch__dot" aria-hidden="true" />
          ) : null}
        </span>
      </div>
    </NineSliceFrame>
  );
}
