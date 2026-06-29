import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { useEventBus } from "../hooks/useEventBus";
import { useControlledCharacterId } from "../hooks/useControlledCharacter";
import { useCharactersList } from "../queries/character-queries";
import { useInteractionUiActions } from "../state/InteractionUiProvider";
import { useInteractionPause } from "../state/InteractionPauseProvider";
import { useToast } from "../components/primitives";
import type { SimulationEvent } from "../../types/api";
import {
  dialogueReducer,
  initialDialogueState,
} from "./dialogue-session-controller";
import {
  adaptDialogueEvent,
  classifyDialogueEvent,
  type NameResolver,
  type PendingInteraction,
} from "./dialogue-adapter";
import { DedupeCache } from "./dialogue-fingerprint";
import {
  ACTIVE_DIALOGUE_KINDS,
  type DialogueOption,
  type DialogueSession,
} from "./dialogue-types";

// THE single owner of the one active DialogueSession (Phase 4). Subscribes to
// the bus only (no second dialogue history elsewhere drives the box):
//   request_player_dialogue → remember the pending F-interaction (correlation)
//   dialogue (player_active)  → open / extend the one session (ambient ignored)
//   player_dialogue_result    → mark all turns received (ok) / drop pending (fail)
//   map_changed               → close
//   controlled id change      → close an active player session
// Owns the dialogue InteractionMode: enters on open, exits on close — so the
// player never has to press Esc to clear it. Turns come ONLY from dialogue
// events (single source); React never calls the API or re-emits dialogue.

const CLOSE_ANIM_MS = 220;
// Safety net: if a player F-interaction never yields a line (network hang),
// release the immediate freeze instead of leaving the world stuck.
const PENDING_OPEN_TIMEOUT_MS = 20000;

let tokenSeq = 0;
function genToken(): string {
  tokenSeq += 1;
  return `dlg_${tokenSeq}_${typeof performance !== "undefined" ? Math.round(performance.now()) : 0}`;
}
function now(): number {
  return typeof performance !== "undefined" ? performance.now() : 0;
}

export interface DialogueSessionValue {
  session: DialogueSession | null;
  advance: () => void;
  chooseOption: (optionId: string) => void;
  close: (reason?: string) => void;
  /** Inject transitional options derived from REAL data (vendor/quest) into the
   * live session. Used by the dialogue enrichers — never fabricated choices. */
  setOptions: (options: DialogueOption[]) => void;
  /** Free-chat (WX-MOVE-REQ-007): send the player's typed line in the active
   * player_active session. WorldScene owns the API call; we only emit the bus
   * intent. No-op unless a live server-backed player_active session exists. */
  say: (message: string) => void;
  /** Free-chat: end the active player conversation. For a live server-backed
   * session this emits the end intent and waits for `player_dialogue_closed`
   * to finalize + unfreeze; a pending/never-opened box is interrupted at once. */
  end: () => void;
}

const Ctx = createContext<DialogueSessionValue | null>(null);

export function DialogueSessionProvider({ children }: { children: ReactNode }) {
  const bus = useEventBus();
  const controlledId = useControlledCharacterId();
  const { data: characters = [] } = useCharactersList();
  const { enterLegacyDialogue, exitLegacyDialogue, returnToExploring } =
    useInteractionUiActions();
  const pause = useInteractionPause();
  const { toast } = useToast();
  const { t } = useTranslation();

  const [state, dispatch] = useReducer(dialogueReducer, initialDialogueState);
  const session = state.session;

  const charsRef = useRef(characters);
  charsRef.current = characters;
  const pending = useRef<PendingInteraction | null>(null);
  const dedupe = useRef(new DedupeCache());
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const modeActive = useRef(false);
  const finalizeTimer = useRef<number | null>(null);
  const pendingOpenTimer = useRef<number | null>(null);

  const resolveName = useCallback<NameResolver>((id) => {
    const c = id ? charsRef.current.find((x) => x.id === id) : undefined;
    return { name: c?.name ?? id ?? "", role: c?.role ?? null };
  }, []);

  const enterMode = useCallback(() => {
    if (modeActive.current) return;
    modeActive.current = true;
    enterLegacyDialogue();
    // Freeze the world (pause ticks + ambient NPC movement) while talking. The
    // ref-counted pause keeps the world frozen across a dialogue→shop handoff.
    pause.acquire("dialogue");
  }, [enterLegacyDialogue, pause]);

  const exitMode = useCallback(
    (reason: "normal" | "interrupt") => {
      if (!modeActive.current) return;
      modeActive.current = false;
      if (reason === "interrupt") returnToExploring();
      else exitLegacyDialogue();
      pause.release("dialogue"); // resume the world unless another overlay holds a lease
    },
    [exitLegacyDialogue, returnToExploring, pause],
  );

  const finalize = useCallback(
    (reason: "normal" | "interrupt") => {
      if (finalizeTimer.current != null) {
        window.clearTimeout(finalizeTimer.current);
        finalizeTimer.current = null;
      }
      if (pendingOpenTimer.current != null) {
        window.clearTimeout(pendingOpenTimer.current);
        pendingOpenTimer.current = null;
      }
      pending.current = null;
      dispatch({ type: "reset" });
      exitMode(reason);
    },
    [exitMode],
  );

  // ── Bus subscriptions (single, stable) ───────────────────────────────────
  useEffect(() => {
    const onRequest = (p: { initiatorId?: string; targetId?: string }) => {
      if (!p?.initiatorId || !p?.targetId) return;
      const token = genToken();
      pending.current = { token, initiatorId: p.initiatorId, targetId: p.targetId, at: now() };
      // Freeze the world + pop the box the INSTANT the player interacts, before
      // the server line arrives — so nearby NPCs stop moving right away and the
      // box shows a "starting a conversation…" state until the line streams in.
      if (!sessionRef.current) {
        const participants = [p.initiatorId, p.targetId].map((id) => {
          const m = resolveName(id);
          return { characterId: id, name: m.name, role: m.role ?? null, portraitUrl: null };
        });
        enterMode();
        dispatch({
          type: "openPending",
          id: `pending:${token}`,
          participants,
          initiatorId: p.initiatorId,
          targetId: p.targetId,
          startedAt: now(),
        });
        if (pendingOpenTimer.current != null) window.clearTimeout(pendingOpenTimer.current);
        pendingOpenTimer.current = window.setTimeout(() => {
          pendingOpenTimer.current = null;
          if (sessionRef.current && sessionRef.current.status === "opening") finalize("interrupt");
        }, PENDING_OPEN_TIMEOUT_MS);
      }
    };

    const onDialogue = (event: SimulationEvent) => {
      const kind = classifyDialogueEvent(event, pending.current);
      if (!ACTIVE_DIALOGUE_KINDS.has(kind)) return; // ambient → bubbles/EventFeed only

      const normalized = adaptDialogueEvent(event, {
        source: "dialogue_event",
        kind,
        resolveName,
      });
      if (!normalized) return;

      const cur = sessionRef.current;
      if (cur && cur.id === normalized.conversationId) {
        dispatch({ type: "extend", normalized });
        return;
      }
      // New conversation. Ignore a duplicate of an already-seen (closed) one.
      // (A pending placeholder from the F-request counts as `cur`, so it is
      // replaced here rather than tripping the dedupe.)
      if (!cur && dedupe.current.has(normalized.fingerprint, now())) return;
      dedupe.current.seenBefore(normalized.fingerprint, now());
      // The real line arrived — cancel the pending-open safety timeout.
      if (pendingOpenTimer.current != null) {
        window.clearTimeout(pendingOpenTimer.current);
        pendingOpenTimer.current = null;
      }
      enterMode();
      dispatch({ type: "open", normalized, startedAt: now() });
    };

    const onResult = (p: { ok?: boolean; targetId?: string; code?: string }) => {
      if (p?.ok) {
        // Free-chat (WX-MOVE-REQ-007): a successful start/say does NOT finalize.
        // The conversation stays OPEN — the opening/reply line already opened or
        // extended the session via the dialogue event. We only clear the pending
        // correlation token; the session ends only on `player_dialogue_closed`.
        pending.current = null;
        return;
      }
      const cur = sessionRef.current;
      if (cur && cur.status === "opening") {
        // start failed before any line arrived — close the pending placeholder
        // and resume the world (don't leave it frozen).
        finalize("interrupt");
      } else if (cur) {
        // A `say` failed on a live session (e.g. the server session expired or
        // the server restarted) — notify and gracefully close.
        if (p?.code === "dialogue_expired") {
          toast({ variant: "warning", title: t("ui.dialogue.expired") });
        }
        finalize("interrupt");
      }
      pending.current = null;
    };

    // Free-chat: server confirmed the conversation is finalized. end()/close()
    // already finalize locally at once, so this is normally a no-op — it only
    // matters as a safety net if a session is somehow still open here.
    const onClosed = () => {
      if (sessionRef.current) finalize("normal");
    };

    const onMapChanged = () => {
      if (sessionRef.current) finalize("interrupt");
    };

    bus.on("request_player_dialogue", onRequest);
    bus.on("dialogue", onDialogue);
    bus.on("player_dialogue_result", onResult);
    bus.on("player_dialogue_closed", onClosed);
    bus.on("map_changed", onMapChanged);
    return () => {
      bus.off("request_player_dialogue", onRequest);
      bus.off("dialogue", onDialogue);
      bus.off("player_dialogue_result", onResult);
      bus.off("player_dialogue_closed", onClosed);
      bus.off("map_changed", onMapChanged);
    };
  }, [bus, resolveName, enterMode, finalize, toast, t]);

  // Controlled character changed mid player-dialogue → interrupt (and tell the
  // server to finalize the live session so it doesn't linger until TTL).
  const lastControlled = useRef(controlledId);
  useEffect(() => {
    if (lastControlled.current !== controlledId) {
      lastControlled.current = controlledId;
      const s = sessionRef.current;
      if (s && s.kind === "player_active") {
        if (!s.id.startsWith("pending:")) {
          bus.emit("player_dialogue_end", { conversationId: s.id });
        }
        finalize("interrupt");
      }
    }
  }, [controlledId, finalize, bus]);

  // Terminal statuses → finalize after a short close window (box can animate).
  useEffect(() => {
    if (!session) return;
    if (session.status === "completing" || session.status === "closed" || session.status === "error") {
      if (finalizeTimer.current != null) return;
      finalizeTimer.current = window.setTimeout(() => {
        finalizeTimer.current = null;
        finalize("normal");
      }, CLOSE_ANIM_MS);
    }
  }, [session, finalize]);

  useEffect(() => () => {
    if (finalizeTimer.current != null) window.clearTimeout(finalizeTimer.current);
    if (pendingOpenTimer.current != null) window.clearTimeout(pendingOpenTimer.current);
  }, []);

  const advance = useCallback(() => dispatch({ type: "advance" }), []);

  // Close an interactive (server-backed) player chat (WX-MOVE-REQ-007): tell the
  // server to finalize it (write both memories + delete the session) AND finalize
  // locally at once, so the box closes and the world resumes immediately — never
  // hanging on the server round-trip. The later `player_dialogue_closed` is then
  // a harmless idempotent safety net.
  const endInteractive = useCallback(
    (s: DialogueSession) => {
      if (!s.id.startsWith("pending:")) {
        bus.emit("player_dialogue_end", { conversationId: s.id });
      }
      finalize(s.status === "opening" ? "interrupt" : "normal");
    },
    [bus, finalize],
  );

  const close = useCallback(() => {
    const s = sessionRef.current;
    if (!s) return;
    // A player_active session is an interactive chat — closing it (leave option /
    // open_shop handoff / close button) finalizes via the server-cleanup path.
    if (s.kind === "player_active") {
      endInteractive(s);
      return;
    }
    dispatch({ type: "close" });
  }, [endInteractive]);

  const chooseOption = useCallback((_optionId: string) => {
    // Option execution lands in DialogueActionAdapter. Here we only own the
    // session; the adapter calls close()/advance() as needed.
  }, []);
  const setOptions = useCallback(
    (options: DialogueOption[]) => dispatch({ type: "setOptions", options }),
    [],
  );

  // Free-chat (WX-MOVE-REQ-007): send the player's typed line. WorldScene is the
  // sole API executor; we only emit the bus intent (single dialogue data source).
  const say = useCallback(
    (message: string) => {
      const s = sessionRef.current;
      if (!s || s.kind !== "player_active" || !s.initiatorId) return;
      if (s.id.startsWith("pending:")) return; // no server session yet
      bus.emit("player_dialogue_say", {
        conversationId: s.id,
        characterId: s.initiatorId,
        message,
      });
    },
    [bus],
  );

  // Free-chat: explicit "end conversation" (composer button / two-stage Esc).
  // Same server-cleanup-and-finalize path as closing an interactive chat.
  const end = useCallback(() => {
    const s = sessionRef.current;
    if (!s) return;
    if (s.kind === "player_active") {
      endInteractive(s);
      return;
    }
    finalize("interrupt");
  }, [endInteractive, finalize]);

  const value = useMemo<DialogueSessionValue>(
    () => ({ session, advance, chooseOption, close, setOptions, say, end }),
    [session, advance, chooseOption, close, setOptions, say, end],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDialogueSession(): DialogueSessionValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useDialogueSession must be used within <DialogueSessionProvider>");
  return v;
}
