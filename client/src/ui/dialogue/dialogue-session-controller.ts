// Pure dialogue session state machine (Phase 4). The React provider holds the
// stateful bits (bus subscriptions, dedup cache, mode integration); ALL session
// transitions live here as a pure reducer so they are exhaustively testable.
//
// Lifecycle: idle → opening → active → (awaiting_choice) → completing → closed → idle

import type {
  DialogueOption,
  DialogueSession,
  DialogueStatus,
  DialogueTurn,
  NormalizedDialogue,
} from "./dialogue-types";

export interface DialogueReducerState {
  session: DialogueSession | null;
}

export const initialDialogueState: DialogueReducerState = { session: null };

export type DialogueReducerAction =
  | {
      type: "openPending";
      id: string;
      participants: DialogueSession["participants"];
      initiatorId: string | null;
      targetId: string | null;
      startedAt: number;
    }
  | { type: "open"; normalized: NormalizedDialogue; startedAt: number }
  | { type: "extend"; normalized: NormalizedDialogue }
  | { type: "markAllReceived" }
  | { type: "advance" }
  | { type: "setOptions"; options: DialogueOption[] }
  | { type: "complete" }
  | { type: "close" }
  | { type: "fail" }
  | { type: "reset" };

function turnIndex(id: string): number {
  const n = Number(id.slice(id.lastIndexOf(":") + 1));
  return Number.isFinite(n) ? n : 0;
}

/** Merge incoming turns into existing (incoming wins per id), sorted by index. */
function mergeTurns(existing: DialogueTurn[], incoming: DialogueTurn[]): DialogueTurn[] {
  const byId = new Map<string, DialogueTurn>();
  for (const t of existing) byId.set(t.id, t);
  for (const t of incoming) byId.set(t.id, t);
  return [...byId.values()].sort((a, b) => turnIndex(a.id) - turnIndex(b.id));
}

function sessionFrom(n: NormalizedDialogue, startedAt: number): DialogueSession {
  return {
    id: n.conversationId,
    kind: n.kind,
    source: n.source,
    initiatorId: n.initiatorId,
    targetId: n.targetId,
    participants: n.participants,
    turns: n.turns,
    currentTurnIndex: 0,
    status: n.turns.length > 0 ? "active" : "opening",
    options: [],
    startedAt,
    gameDay: n.gameDay,
    gameTick: n.gameTick,
    fingerprint: n.fingerprint,
    allTurnsReceived: n.isFinal,
    context: n.context,
  };
}

export function dialogueReducer(
  state: DialogueReducerState,
  action: DialogueReducerAction,
): DialogueReducerState {
  const s = state.session;
  switch (action.type) {
    case "openPending":
      // Placeholder session shown the instant the player presses F — before the
      // server line arrives — so the world freezes immediately and the box pops
      // up with a "starting a conversation…" state. Replaced by the real `open`.
      return {
        session: {
          id: action.id,
          kind: "player_active",
          source: "player_dialogue_result",
          initiatorId: action.initiatorId,
          targetId: action.targetId,
          participants: action.participants,
          turns: [],
          currentTurnIndex: 0,
          status: "opening",
          options: [],
          startedAt: action.startedAt,
          fingerprint: action.id,
          allTurnsReceived: false,
        },
      };
    case "open":
      return { session: sessionFrom(action.normalized, action.startedAt) };

    case "extend": {
      if (!s || s.id !== action.normalized.conversationId) return state;
      const turns = mergeTurns(s.turns, action.normalized.turns);
      return {
        session: {
          ...s,
          participants: action.normalized.participants.length ? action.normalized.participants : s.participants,
          turns,
          status: s.status === "opening" && turns.length > 0 ? "active" : s.status,
          allTurnsReceived: s.allTurnsReceived || action.normalized.isFinal,
          context: action.normalized.context ?? s.context,
        },
      };
    }

    case "markAllReceived":
      if (!s) return state;
      return { session: { ...s, allTurnsReceived: true } };

    case "advance": {
      if (!s) return state;
      if (s.status !== "active") return state;
      const last = s.turns.length - 1;
      if (s.currentTurnIndex < last) {
        return { session: { ...s, currentTurnIndex: s.currentTurnIndex + 1 } };
      }
      // At the last turn.
      if (s.options.length > 0) {
        return { session: { ...s, status: "awaiting_choice" as DialogueStatus } };
      }
      if (s.allTurnsReceived) {
        return { session: { ...s, status: "completing" as DialogueStatus } };
      }
      return state; // last turn but more may still arrive
    }

    case "setOptions": {
      if (!s) return state;
      const atLast = s.currentTurnIndex >= s.turns.length - 1;
      return {
        session: {
          ...s,
          options: action.options,
          status: atLast && action.options.length > 0 ? "awaiting_choice" : s.status,
        },
      };
    }

    case "complete":
      if (!s) return state;
      return { session: { ...s, status: "completing" } };

    case "close":
      if (!s) return state;
      return { session: { ...s, status: "closed" } };

    case "fail":
      if (!s) return state;
      return { session: { ...s, status: "error" } };

    case "reset":
      return { session: null };

    default:
      return state;
  }
}

// ── Read helpers (used by UI + provider) ───────────────────────────────────

export function currentTurn(session: DialogueSession | null): DialogueTurn | null {
  if (!session || session.turns.length === 0) return null;
  return session.turns[Math.min(session.currentTurnIndex, session.turns.length - 1)] ?? null;
}

export function isAtLastTurn(session: DialogueSession | null): boolean {
  if (!session) return false;
  return session.currentTurnIndex >= session.turns.length - 1;
}

export function currentSpeaker(session: DialogueSession | null) {
  const turn = currentTurn(session);
  if (!turn) return null;
  return (
    session?.participants.find((p) => p.characterId === turn.speakerId) ?? {
      characterId: turn.speakerId,
      name: turn.speakerName,
      portraitUrl: turn.portraitUrl ?? null,
      role: null,
    }
  );
}
