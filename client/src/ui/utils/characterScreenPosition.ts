// Read a character's on-screen (page/viewport) position from the PUBLIC scene
// hook only. Never touches Phaser sprites / camera / scene internals (Phase 3
// red line). `window.__WX_SCENE__.getCharacters()` already returns page-space
// coordinates (canvas bounding-rect offset folded in — see WorldScene
// exposeE2eSceneHook), so NO extra canvas-offset correction is needed here.

export interface SceneCharacter {
  id: string;
  name: string;
  worldX: number;
  worldY: number;
  /** Foot point, page/viewport coords. */
  screenX: number;
  screenY: number;
  /** Body-center point (foot raised ~0.4 body height), page/viewport coords. */
  clickX: number;
  clickY: number;
}

interface SceneHook {
  getCharacters?: () => SceneCharacter[];
}

function readSceneHook(): SceneHook | null {
  if (typeof window === "undefined") return null;
  const hook = (window as unknown as { __WX_SCENE__?: SceneHook }).__WX_SCENE__;
  return hook ?? null;
}

export interface CharacterScreenPosition {
  id: string;
  /** Anchor target point (body center), page coords. */
  anchorX: number;
  anchorY: number;
  /** Foot point, page coords (used by the selection marker). */
  footX: number;
  footY: number;
  onScreen: boolean;
}

/**
 * Resolve one character's screen position by id. Returns null when the scene
 * hook is unavailable or the character is not currently rendered (e.g. on
 * another map). `onScreen` is false when the point falls outside the viewport.
 */
export function readCharacterScreenPosition(
  id: string | null,
  viewportWidth: number = typeof window !== "undefined" ? window.innerWidth : 0,
  viewportHeight: number = typeof window !== "undefined" ? window.innerHeight : 0,
): CharacterScreenPosition | null {
  if (!id) return null;
  const hook = readSceneHook();
  if (!hook?.getCharacters) return null;

  let list: SceneCharacter[];
  try {
    list = hook.getCharacters();
  } catch {
    return null;
  }
  const found = list.find((c) => c.id === id);
  if (!found) return null;

  const anchorX = found.clickX;
  const anchorY = found.clickY;
  const onScreen =
    anchorX >= 0 &&
    anchorY >= 0 &&
    anchorX <= viewportWidth &&
    anchorY <= viewportHeight;

  return {
    id,
    anchorX,
    anchorY,
    footX: found.screenX,
    footY: found.screenY,
    onScreen,
  };
}
