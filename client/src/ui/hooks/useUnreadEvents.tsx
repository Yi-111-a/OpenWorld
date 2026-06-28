import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { SimulationEvent } from "../../types/api";

// Reuses the EXISTING events array (maintained by AppContent's single sim_event
// listener) rather than opening a second subscription. The array is provided
// via context; only the unread badge and the drawer consume it, so the rest of
// the HUD does not re-render on every event. We never copy the whole array into
// HUD state — just a read-watermark id.

interface EventsContextValue {
  events: SimulationEvent[];
}

const EventsContext = createContext<EventsContextValue>({ events: [] });

export function EventsProvider({
  events,
  children,
}: {
  events: SimulationEvent[];
  children: ReactNode;
}) {
  const value = useMemo(() => ({ events }), [events]);
  return <EventsContext.Provider value={value}>{children}</EventsContext.Provider>;
}

/** Full event list for the drawer adapter. */
export function useEventsList(): SimulationEvent[] {
  return useContext(EventsContext).events;
}

const IMPORTANT_TYPES = /(combat|attack|quest|defeat|death)/i;

export interface UnreadEvents {
  unreadCount: number;
  hasImportantUnread: boolean;
  markRead: () => void;
}

/**
 * Unread count derived from the shared events array. Events are newest-first;
 * we remember the id at the top when last read and count everything newer.
 */
export function useUnreadEvents(): UnreadEvents {
  const { events } = useContext(EventsContext);
  const [lastReadId, setLastReadId] = useState<string | null>(null);

  const { unreadCount, hasImportantUnread } = useMemo(() => {
    if (events.length === 0) return { unreadCount: 0, hasImportantUnread: false };
    // Everything newer than the watermark is unread. A null/absent watermark
    // (nothing read yet, or it fell off the 50-event cap) means all unread.
    const idx = lastReadId ? events.findIndex((e) => e.id === lastReadId) : -1;
    const count = idx < 0 ? events.length : idx;
    const unread = events.slice(0, count);
    const important = unread.some(
      (e) => IMPORTANT_TYPES.test(e.type) || (e.dramScore ?? 0) >= 6,
    );
    return { unreadCount: count, hasImportantUnread: important };
  }, [events, lastReadId]);

  const markRead = useCallback(() => {
    setLastReadId(events[0]?.id ?? null);
  }, [events]);

  return { unreadCount, hasImportantUnread, markRead };
}
