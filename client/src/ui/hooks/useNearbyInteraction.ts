import { useEffect, useRef, useState } from "react";
import type { CharacterInfo } from "../../types/api";
import {
  evaluateInteractionDistance,
  type NearbyInteractionState,
} from "../utils/interaction-distance";
import {
  readActiveMapId,
  readSceneWorldPositions,
  resolveWorldPosition,
} from "../utils/scene-positions";

// Derives whether the controlled character is close enough to a target to talk
// (Phase 3). UI affordance only — the server is the final authority.
//
// Positions: the controlled character's LIVE pixel position comes from the
// public window.__WX_CONTROL__ debug contract (updated as the player walks);
// map id + the target's position come from the characters React Query. Recompute
// is a low-frequency poll (4 Hz) — NOT per animation frame — and React state is
// updated ONLY when the qualitative result (reason/isNearby) changes.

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

const POLL_MS = 250;

const INITIAL: NearbyInteractionState = {
  sameMap: false,
  distance: null,
  isNearby: false,
  canAttemptInteraction: false,
  reason: "no_controlled_character",
};

export function useNearbyInteraction(
  controlledId: string | null,
  targetId: string | null,
  characters: CharacterInfo[],
): NearbyInteractionState {
  const [state, setState] = useState<NearbyInteractionState>(INITIAL);
  const stateRef = useRef(state);
  stateRef.current = state;
  // Keep characters in a ref so the poll interval need not re-bind on each
  // query refresh.
  const charsRef = useRef(characters);
  charsRef.current = characters;

  useEffect(() => {
    const compute = () => {
      const chars = charsRef.current;
      const control = readControl();
      const scene = readSceneWorldPositions();
      const active = readActiveMapId();
      const controlledChar = controlledId ? chars.find((c) => c.id === controlledId) : undefined;
      const targetChar = targetId ? chars.find((c) => c.id === targetId) : undefined;

      // Prefer live sprite positions; the controlled char's freshest pixel pos
      // is __WX_CONTROL__ (synced each move).
      let controlled = controlledId ? resolveWorldPosition(controlledId, controlledChar, scene, active) : null;
      if (controlled && control && !scene.has(controlledId ?? "")) {
        controlled = { ...controlled, x: control.x ?? controlled.x, y: control.y ?? controlled.y };
      }
      const target = targetId ? resolveWorldPosition(targetId, targetChar, scene, active) : null;

      const next = evaluateInteractionDistance({
        controlledId,
        targetId,
        controlled,
        target,
        multiMap: readMultiMap(),
      });

      const cur = stateRef.current;
      if (
        cur.reason !== next.reason ||
        cur.isNearby !== next.isNearby ||
        cur.canAttemptInteraction !== next.canAttemptInteraction ||
        cur.sameMap !== next.sameMap
      ) {
        setState(next);
      }
    };

    compute();
    const timer = window.setInterval(compute, POLL_MS);
    return () => window.clearInterval(timer);
  }, [controlledId, targetId]);

  return state;
}
