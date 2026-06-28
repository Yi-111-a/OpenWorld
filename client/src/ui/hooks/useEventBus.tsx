import { createContext, useContext, type ReactNode } from "react";
import type Phaser from "phaser";

// Provides the single Phaser EventBus (injected into <App>) to HUD hooks via
// context, so hooks never reach for globals and tests can supply a fake bus.
const EventBusContext = createContext<Phaser.Events.EventEmitter | null>(null);

export function EventBusProvider({
  eventBus,
  children,
}: {
  eventBus: Phaser.Events.EventEmitter;
  children: ReactNode;
}) {
  return (
    <EventBusContext.Provider value={eventBus}>{children}</EventBusContext.Provider>
  );
}

export function useEventBus(): Phaser.Events.EventEmitter {
  const bus = useContext(EventBusContext);
  if (!bus) {
    throw new Error("useEventBus must be used within an <EventBusProvider>");
  }
  return bus;
}
