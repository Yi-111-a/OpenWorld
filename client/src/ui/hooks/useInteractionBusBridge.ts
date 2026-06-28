import { useEffect } from "react";
import { useEventBus } from "./useEventBus";
import { useInteractionUiActions } from "../state/InteractionUiProvider";
import { isModalInteractionActive } from "../input/input-guards";

// Single bridge from the Phaser event bus / canvas into interaction UI state
// (Phase 3).
//
//   character_clicked(id) → selectCharacter(id)   (lightweight selection only —
//                           NO large panel; Shop/Combat are no longer driven by
//                           selection in the redesigned HUD)
//   map_changed({mapId})  → returnToExploring()    (clear selection + surfaces)
//   blank canvas click    → clearCharacterSelection() (but NOT when it was a
//                           character click, and NOT while an overlay is open)
//
// Subscribes exactly once (symmetric on/off → StrictMode-safe). Does NOT touch
// control_changed: the controlled id has its own single source
// (useControlledCharacterId); selection is intentionally NOT cleared when
// possession changes.

// A canvas pointerdown that lands on a character emits character_clicked a beat
// later (Phaser processes input on its step). So on a canvas click we wait this
// long and only clear the selection if NO selection arrived in the meantime —
// "current-frame protection" against clearing a just-made selection. Ground
// pathfinding is untouched (we never preventDefault/stopPropagation).
const CLEAR_GRACE_MS = 140;

export function useInteractionBusBridge(): void {
  const bus = useEventBus();
  const { selectCharacter, clearCharacterSelection, returnToExploring } =
    useInteractionUiActions();

  useEffect(() => {
    let lastSelectAt = 0;

    const onClick = (id: string) => {
      if (typeof id === "string" && id) {
        lastSelectAt = performance.now();
        selectCharacter(id);
      }
    };
    const onMapChanged = () => returnToExploring();

    const onPointerDown = (e: PointerEvent | MouseEvent) => {
      const target = e.target as Element | null;
      // Only blank clicks on the game canvas — HUD elements are their own target.
      if (!target || target.tagName !== "CANVAS") return;
      const at = performance.now();
      window.setTimeout(() => {
        // A character was (de)selected by this very gesture → keep it.
        if (lastSelectAt >= at - CLEAR_GRACE_MS) return;
        // Defer to any open overlay; never steal its dismissal.
        if (isModalInteractionActive()) return;
        clearCharacterSelection();
      }, CLEAR_GRACE_MS);
    };

    bus.on("character_clicked", onClick);
    bus.on("map_changed", onMapChanged);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      bus.off("character_clicked", onClick);
      bus.off("map_changed", onMapChanged);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [bus, selectCharacter, clearCharacterSelection, returnToExploring]);
}
