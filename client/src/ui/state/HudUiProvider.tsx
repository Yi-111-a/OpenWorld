import {
  createContext,
  useContext,
  useMemo,
  useReducer,
  type ReactNode,
} from "react";

// HUD-only UI state (NOT server data). Zustand is not a project dependency, so
// this uses Context + useReducer. State and dispatch live in separate contexts
// so components that only dispatch don't re-render on state changes.
//
// Deliberately holds ONLY ephemeral UI flags — never characters/needs/quests/
// inventory/events/time (those belong to React Query or event-bridge hooks).

export type LegacyPanel =
  | null
  | "world-map"
  | "quests"
  | "timeline"
  | "god-mode"
  | "sandbox-chat"
  | "debug";

export interface HudUiState {
  systemMenuOpen: boolean;
  eventFeedOpen: boolean;
  tutorialDismissed: boolean;
  legacyPanel: LegacyPanel;
}

type Action =
  | { type: "setSystemMenu"; open: boolean }
  | { type: "toggleSystemMenu" }
  | { type: "setEventFeed"; open: boolean }
  | { type: "toggleEventFeed" }
  | { type: "dismissTutorial" }
  | { type: "openLegacyPanel"; panel: Exclude<LegacyPanel, null> }
  | { type: "closeLegacyPanel" };

const initialState: HudUiState = {
  systemMenuOpen: false,
  eventFeedOpen: false,
  tutorialDismissed: false,
  legacyPanel: null,
};

function reducer(state: HudUiState, action: Action): HudUiState {
  switch (action.type) {
    case "setSystemMenu":
      return { ...state, systemMenuOpen: action.open };
    case "toggleSystemMenu":
      return { ...state, systemMenuOpen: !state.systemMenuOpen };
    case "setEventFeed":
      return { ...state, eventFeedOpen: action.open };
    case "toggleEventFeed":
      return { ...state, eventFeedOpen: !state.eventFeedOpen };
    case "dismissTutorial":
      return { ...state, tutorialDismissed: true };
    case "openLegacyPanel":
      // Opening a legacy panel also closes the system menu that launched it.
      return { ...state, legacyPanel: action.panel, systemMenuOpen: false };
    case "closeLegacyPanel":
      return { ...state, legacyPanel: null };
    default:
      return state;
  }
}

export interface HudUiActions {
  setSystemMenu: (open: boolean) => void;
  toggleSystemMenu: () => void;
  setEventFeed: (open: boolean) => void;
  toggleEventFeed: () => void;
  dismissTutorial: () => void;
  openLegacyPanel: (panel: Exclude<LegacyPanel, null>) => void;
  closeLegacyPanel: () => void;
}

const StateContext = createContext<HudUiState | null>(null);
const ActionsContext = createContext<HudUiActions | null>(null);

export function HudUiProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initialState);
  const actions = useMemo<HudUiActions>(
    () => ({
      setSystemMenu: (open) => dispatch({ type: "setSystemMenu", open }),
      toggleSystemMenu: () => dispatch({ type: "toggleSystemMenu" }),
      setEventFeed: (open) => dispatch({ type: "setEventFeed", open }),
      toggleEventFeed: () => dispatch({ type: "toggleEventFeed" }),
      dismissTutorial: () => dispatch({ type: "dismissTutorial" }),
      openLegacyPanel: (panel) => dispatch({ type: "openLegacyPanel", panel }),
      closeLegacyPanel: () => dispatch({ type: "closeLegacyPanel" }),
    }),
    [],
  );
  return (
    <ActionsContext.Provider value={actions}>
      <StateContext.Provider value={state}>{children}</StateContext.Provider>
    </ActionsContext.Provider>
  );
}

export function useHudUiState(): HudUiState {
  const s = useContext(StateContext);
  if (!s) throw new Error("useHudUiState must be used within <HudUiProvider>");
  return s;
}

export function useHudUiActions(): HudUiActions {
  const a = useContext(ActionsContext);
  if (!a) throw new Error("useHudUiActions must be used within <HudUiProvider>");
  return a;
}
