import {
  createContext,
  useContext,
  useMemo,
  useReducer,
  type ReactNode,
} from "react";
import type { OwnedInteractionMode } from "../input/shortcut-priority";

// Interaction UI state (Phase 3). Sibling of HudUiProvider, same Context +
// useReducer pattern — NOT a second copy of the same concern: HudUiProvider owns
// HUD windows (system menu / event feed / legacy panels), this owns the
// character selection + which interaction surface is on top.
//
// Holds ONLY ephemeral UI state. The selected character's *data* never lives
// here — it is looked up from the existing characters React Query by id.
//
// `mode` is the interaction-owned sub-mode (one of OwnedInteractionMode). The
// full seven-mode priority (incl. system_menu/event_feed/legacy_modal) is
// derived at read time via resolveEffectiveMode(mode, hudFlags).

export interface InteractionUiState {
  mode: OwnedInteractionMode;
  selectedCharacterId: string | null;
  selectedAt: number | null;
}

type Action =
  | { type: "selectCharacter"; id: string; at: number }
  | { type: "clearCharacterSelection" }
  | { type: "openCharacterProfile" }
  | { type: "closeCharacterProfile" }
  | { type: "enterLegacyDialogue" }
  | { type: "exitLegacyDialogue" }
  | { type: "returnToExploring" };

const initialState: InteractionUiState = {
  mode: "exploring",
  selectedCharacterId: null,
  selectedAt: null,
};

function reducer(state: InteractionUiState, action: Action): InteractionUiState {
  switch (action.type) {
    case "selectCharacter":
      return {
        mode: "character_selected",
        selectedCharacterId: action.id,
        selectedAt: action.at,
      };
    case "clearCharacterSelection":
    case "returnToExploring":
      return { mode: "exploring", selectedCharacterId: null, selectedAt: null };
    case "openCharacterProfile":
      // Only meaningful with a selection; guard keeps mode coherent.
      if (!state.selectedCharacterId) return state;
      return { ...state, mode: "character_profile" };
    case "closeCharacterProfile":
    case "exitLegacyDialogue":
      return {
        ...state,
        mode: state.selectedCharacterId ? "character_selected" : "exploring",
      };
    case "enterLegacyDialogue":
      return { ...state, mode: "legacy_dialogue" };
    default:
      return state;
  }
}

export interface InteractionUiActions {
  selectCharacter: (id: string) => void;
  clearCharacterSelection: () => void;
  openCharacterProfile: () => void;
  closeCharacterProfile: () => void;
  enterLegacyDialogue: () => void;
  exitLegacyDialogue: () => void;
  returnToExploring: () => void;
}

const StateContext = createContext<InteractionUiState | null>(null);
const ActionsContext = createContext<InteractionUiActions | null>(null);

/** Monotonic-ish wall clock for `selectedAt`. Wall time is fine here — this is
 * a presentation timestamp (recency / same-frame protection), not authoritative
 * domain state. */
function now(): number {
  return typeof performance !== "undefined" ? performance.now() : 0;
}

export function InteractionUiProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initialState);
  const actions = useMemo<InteractionUiActions>(
    () => ({
      selectCharacter: (id) => dispatch({ type: "selectCharacter", id, at: now() }),
      clearCharacterSelection: () => dispatch({ type: "clearCharacterSelection" }),
      openCharacterProfile: () => dispatch({ type: "openCharacterProfile" }),
      closeCharacterProfile: () => dispatch({ type: "closeCharacterProfile" }),
      enterLegacyDialogue: () => dispatch({ type: "enterLegacyDialogue" }),
      exitLegacyDialogue: () => dispatch({ type: "exitLegacyDialogue" }),
      returnToExploring: () => dispatch({ type: "returnToExploring" }),
    }),
    [],
  );
  return (
    <ActionsContext.Provider value={actions}>
      <StateContext.Provider value={state}>{children}</StateContext.Provider>
    </ActionsContext.Provider>
  );
}

export function useInteractionUiState(): InteractionUiState {
  const s = useContext(StateContext);
  if (!s) throw new Error("useInteractionUiState must be used within <InteractionUiProvider>");
  return s;
}

export function useInteractionUiActions(): InteractionUiActions {
  const a = useContext(ActionsContext);
  if (!a) throw new Error("useInteractionUiActions must be used within <InteractionUiProvider>");
  return a;
}
