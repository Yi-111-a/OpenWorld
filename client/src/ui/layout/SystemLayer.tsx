import { EventFeedDrawerAdapter } from "../components/events/EventFeedDrawerAdapter";

// Top system surfaces. The event drawer reuses the existing EventFeed; toasts
// render via ToastViewport in GameUiRoot.
export function SystemLayer() {
  return <EventFeedDrawerAdapter />;
}
