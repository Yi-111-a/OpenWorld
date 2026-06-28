import { useTranslation } from "react-i18next";
import { EmptyState, PixelDrawer, UiIcon } from "../primitives";
import { EventFeed } from "../../panels/EventFeed";
import { useHudUiActions, useHudUiState } from "../../state/HudUiProvider";
import {
  useEventsList,
  useUnreadEvents,
} from "../../hooks/useUnreadEvents";

/**
 * Hosts the EXISTING EventFeed inside a right drawer — reusing its data/format
 * logic verbatim (no second SSE / sim_event subscription). Marks events read on
 * close (per product semantics). Never stops the simulation.
 */
export function EventFeedDrawerAdapter() {
  const { t } = useTranslation();
  const { eventFeedOpen } = useHudUiState();
  const { setEventFeed } = useHudUiActions();
  const { markRead } = useUnreadEvents();
  const events = useEventsList();

  const close = () => {
    markRead();
    setEventFeed(false);
  };

  return (
    <PixelDrawer
      open={eventFeedOpen}
      onClose={close}
      direction="right"
      title={t("ui.hud.events")}
    >
      {events.length === 0 ? (
        <EmptyState
          icon={<UiIcon name="scroll" decorative size="lg" />}
          title={t("ui.common.empty")}
        />
      ) : (
        <EventFeed events={events} />
      )}
    </PixelDrawer>
  );
}
