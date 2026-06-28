import { createContext, useContext, type ReactNode } from "react";
import type { HudLegacyActions } from "../layout/hud-legacy-actions";

// Provides the transitional legacy-window callbacks (supplied by AppContent) to
// any HUD component, avoiding prop drilling. Not a new global contract — just a
// context-scoped bridge that shrinks as windows are migrated.

const LegacyActionsContext = createContext<HudLegacyActions | null>(null);

export function LegacyActionsProvider({
  actions,
  children,
}: {
  actions: HudLegacyActions;
  children: ReactNode;
}) {
  return (
    <LegacyActionsContext.Provider value={actions}>
      {children}
    </LegacyActionsContext.Provider>
  );
}

export function useHudLegacyActions(): HudLegacyActions {
  const a = useContext(LegacyActionsContext);
  if (!a) {
    throw new Error(
      "useHudLegacyActions must be used within a <LegacyActionsProvider>",
    );
  }
  return a;
}
