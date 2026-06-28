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
  /** The vendor whose shop is open while `mode === "shop"` (else null). */
  activeVendorId: string | null;
}

type Action =
  | { type: "selectCharacter"; id: string; at: number }
  | { type: "clearCharacterSelection" }
  | { type: "openCharacterProfile" }
  | { type: "closeCharacterProfile" }
  | { type: "enterLegacyDialogue" }
  | { type: "exitLegacyDialogue" }
  | { type: "openShop"; vendorId: string }
  | { type: "closeShop" }
  | { type: "openQuestJournal" }
  | { type: "closeQuestJournal" }
  | { type: "returnToExploring" };

const initialState: InteractionUiState = {
  mode: "exploring",
  selectedCharacterId: null,
  selectedAt: null,
  activeVendorId: null,
};

/** Mode to restore when a blocking overlay (shop / quest journal) closes:
 * back to the selected character if one is still selected, else exploring. */
function overlayReturnMode(state: InteractionUiState): OwnedInteractionMode {
  return state.selectedCharacterId ? "character_selected" : "exploring";
}

function reducer(state: InteractionUiState, action: Action): InteractionUiState {
  switch (action.type) {
    case "selectCharacter":
      return {
        mode: "character_selected",
        selectedCharacterId: action.id,
        selectedAt: action.at,
        activeVendorId: null,
      };
    case "clearCharacterSelection":
    case "returnToExploring":
      return { mode: "exploring", selectedCharacterId: null, selectedAt: null, activeVendorId: null };
    case "openCharacterProfile":
      // Only meaningful with a selection; guard keeps mode coherent.
      if (!state.selectedCharacterId) return state;
      return { ...state, mode: "character_profile" };
    case "closeCharacterProfile":
      return {
        ...state,
        mode: state.selectedCharacterId ? "character_selected" : "exploring",
      };
    case "exitLegacyDialogue":
      // The dialogue session finalises on a delay. If we already transitioned to
      // a shop / quest journal (dialogue→shop handoff), do NOT reset the mode.
      if (state.mode !== "legacy_dialogue") return state;
      return {
        ...state,
        mode: state.selectedCharacterId ? "character_selected" : "exploring",
      };
    case "enterLegacyDialogue":
      return { ...state, mode: "legacy_dialogue" };
    // Shop / quest journal: one blocking overlay at a time. Opening keeps the
    // current selection so closing can return to character_selected.
    case "openShop":
      return { ...state, mode: "shop", activeVendorId: action.vendorId };
    case "closeShop":
      return { ...state, mode: overlayReturnMode(state), activeVendorId: null };
    case "openQuestJournal":
      return { ...state, mode: "quest_journal" };
    case "closeQuestJournal":
      return { ...state, mode: overlayReturnMode(state) };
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
  openShop: (vendorId: string) => void;
  closeShop: () => void;
  openQuestJournal: () => void;
  closeQuestJournal: () => void;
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
      openShop: (vendorId) => dispatch({ type: "openShop", vendorId }),
      closeShop: () => dispatch({ type: "closeShop" }),
      openQuestJournal: () => dispatch({ type: "openQuestJournal" }),
      closeQuestJournal: () => dispatch({ type: "closeQuestJournal" }),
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
