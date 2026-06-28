import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { useEventBus } from "../hooks/useEventBus";
import { useControlledCharacterId } from "../hooks/useControlledCharacter";
import { useCharactersList } from "../queries/character-queries";
import {
  useInteractionUiState,
  useInteractionUiActions,
} from "../state/InteractionUiProvider";
import { useToast } from "../components/primitives";
import {
  evaluateInteractionDistance,
  findNearestInteractable,
  type NearbyReason,
} from "../utils/interaction-distance";
import { gameErrorMessageKey } from "../errors/game-error-map";
import { isRedesignedDialogueBoxEnabled } from "../config/ui-features";
import {
  readActiveMapId,
  readSceneWorldPositions,
  resolveWorldPosition,
} from "../utils/scene-positions";

// Shared F-interaction controller (Phase 3B). One instance for the whole HUD so
// the request lock is shared between the keyboard (F) and the anchor card button
// — both call requestInteraction().
//
// Flow: validate UI-side (controlled? target? same map? in range?) → on success
// emit `request_player_dialogue {initiatorId,targetId}` on the bus. WorldScene
// (the SINGLE owner of player dialogue + sprite bubbles) executes it and emits
// back `player_dialogue_result {ok,targetId,error?}`. React never calls
// /api/player-dialogue itself, so a dialogue is never opened twice and the
// sprite bubbles are preserved.

interface ControlGlobal {
  id: string;
  x?: number;
  y?: number;
}
function readControl(): ControlGlobal | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { __WX_CONTROL__?: ControlGlobal | null }).__WX_CONTROL__ ?? null;
}
function readMultiMap(): boolean {
  if (typeof window === "undefined") return false;
  return !!(window as unknown as { __WX_MAP__?: { multiMap?: boolean } }).__WX_MAP__?.multiMap;
}

const REASON_TO_CODE: Record<NearbyReason, string> = {
  ok: "unknown",
  no_controlled_character: "not_controlled",
  no_target: "no_target",
  same_character: "same_character",
  different_map: "different_map",
  too_far: "too_far",
  missing_position: "missing_position",
};

interface InteractionControllerValue {
  requestInteraction: () => void;
  pending: boolean;
}

const Ctx = createContext<InteractionControllerValue | null>(null);

const PENDING_TIMEOUT_MS = 15_000;

export function InteractionControllerProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const bus = useEventBus();
  const controlledId = useControlledCharacterId();
  const { data: characters = [] } = useCharactersList();
  const { selectedCharacterId } = useInteractionUiState();
  const { selectCharacter, enterLegacyDialogue } = useInteractionUiActions();
  const { toast } = useToast();

  const [pending, setPending] = useState(false);

  // Refs so the stable bus listener / callback read fresh values.
  const ctrlRef = useRef(controlledId);
  ctrlRef.current = controlledId;
  const charsRef = useRef(characters);
  charsRef.current = characters;
  const selRef = useRef(selectedCharacterId);
  selRef.current = selectedCharacterId;
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const timeoutRef = useRef<number | null>(null);

  const showError = useCallback(
    (code: string) => {
      toast({ variant: "error", title: t(gameErrorMessageKey(code)) });
    },
    [toast, t],
  );

  const clearPending = useCallback(() => {
    setPending(false);
    if (timeoutRef.current != null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }, []);

  // Listen for WorldScene's result of an F-initiated dialogue.
  useEffect(() => {
    const onResult = (payload: { ok: boolean; targetId?: string; error?: string }) => {
      clearPending();
      if (payload?.ok) {
        // With the redesigned DialogueBox, the DialogueSessionProvider owns the
        // dialogue mode lifecycle (enter on open, auto-exit on close). Only the
        // legacy fallback needs the controller to enter it here.
        if (!isRedesignedDialogueBoxEnabled()) enterLegacyDialogue();
      } else {
        showError("network_error");
      }
    };
    bus.on("player_dialogue_result", onResult);
    return () => {
      bus.off("player_dialogue_result", onResult);
    };
  }, [bus, clearPending, enterLegacyDialogue, showError]);

  const requestInteraction = useCallback(() => {
    if (pendingRef.current) return; // request lock: F repeat does not re-send

    const controlled = ctrlRef.current;
    if (!controlled) {
      showError("not_controlled");
      return;
    }

    const chars = charsRef.current;
    const control = readControl();
    const multiMap = readMultiMap();
    // Positions come from the LIVE sprites (active map), not the server record
    // whose x/y are null for location-anchored NPCs.
    const scene = readSceneWorldPositions();
    const active = readActiveMapId();
    let controlledPos = resolveWorldPosition(controlled, chars.find((c) => c.id === controlled), scene, active);
    if (controlledPos && control && !scene.has(controlled)) {
      controlledPos = { ...controlledPos, x: control.x ?? controlledPos.x, y: control.y ?? controlledPos.y };
    }
    const candidates = chars.map((c) => {
      const pos = resolveWorldPosition(c.id, c, scene, active);
      return { id: c.id, mapId: pos?.mapId ?? c.mapId, x: pos?.x ?? null, y: pos?.y ?? null };
    });

    const evalTarget = (id: string) => {
      const pos = candidates.find((c) => c.id === id) ?? null;
      return evaluateInteractionDistance({
        controlledId: controlled,
        targetId: id,
        controlled: controlledPos,
        target: pos ? { mapId: pos.mapId, x: pos.x, y: pos.y } : null,
        multiMap,
      });
    };

    // Target priority (spec §2.6): use the current selection ONLY if it is a
    // valid same-map, in-range, non-self target; otherwise fall back to the
    // nearest valid NPC. A stale/far selection must not block talking to whoever
    // is actually nearby — that was the "F does nothing" regression.
    let targetId: string | null = null;
    let fallbackReason: ReturnType<typeof evalTarget>["reason"] | null = null;
    const selected = selRef.current;
    if (selected && selected !== controlled) {
      const v = evalTarget(selected);
      if (v.canAttemptInteraction) targetId = selected;
      else fallbackReason = v.reason;
    }
    if (!targetId) {
      const nearest = findNearestInteractable(controlled, controlledPos, candidates, { multiMap });
      if (nearest) {
        targetId = nearest;
        selectCharacter(nearest); // select then interact (default)
      }
    }
    if (!targetId) {
      showError(fallbackReason ? REASON_TO_CODE[fallbackReason] : "no_target");
      return;
    }

    const verdict = evalTarget(targetId);
    if (!verdict.canAttemptInteraction) {
      showError(REASON_TO_CODE[verdict.reason]);
      return;
    }

    setPending(true);
    timeoutRef.current = window.setTimeout(() => {
      timeoutRef.current = null;
      setPending(false); // safety release if no result ever arrives
    }, PENDING_TIMEOUT_MS);
    bus.emit("request_player_dialogue", { initiatorId: controlled, targetId });
    // The server generates the line via the LLM (a few seconds) before the box
    // opens — surface a "starting a conversation…" hint so the player knows F
    // worked and the dialogue is on its way (instead of feeling like nothing
    // happened).
    toast({ variant: "info", title: t("ui.interaction.startingDialogue") });
  }, [bus, selectCharacter, showError, toast, t]);

  useEffect(() => () => {
    if (timeoutRef.current != null) window.clearTimeout(timeoutRef.current);
  }, []);

  const value = useMemo<InteractionControllerValue>(
    () => ({ requestInteraction, pending }),
    [requestInteraction, pending],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useInteractionController(): InteractionControllerValue {
  const v = useContext(Ctx);
  if (!v)
    throw new Error("useInteractionController must be used within <InteractionControllerProvider>");
  return v;
}
