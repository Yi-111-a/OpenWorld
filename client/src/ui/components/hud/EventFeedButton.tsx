import { useTranslation } from "react-i18next";
import { UiIcon } from "../primitives";
import { useHudUiActions } from "../../state/HudUiProvider";
import { useUnreadEvents } from "../../hooks/useUnreadEvents";
import "./hud.css";

/** Right-edge collapsed event tab with an unread badge. Opens the drawer. */
export function EventFeedButton() {
  const { t } = useTranslation();
  const { unreadCount, hasImportantUnread } = useUnreadEvents();
  const { toggleEventFeed } = useHudUiActions();

  return (
    <button
      type="button"
      className="wx-eft"
      aria-label={
        unreadCount > 0
          ? `${t("ui.hud.events")} (${unreadCount})`
          : t("ui.hud.events")
      }
      onClick={() => toggleEventFeed()}
    >
      <UiIcon name="scroll" decorative size="md" />
      <span className="wx-eft__label">{t("ui.hud.events")}</span>
      {unreadCount > 0 ? (
        <span className="wx-eft__badge" data-important={hasImportantUnread || undefined}>
          {unreadCount > 99 ? "99+" : unreadCount}
        </span>
      ) : null}
    </button>
  );
}
