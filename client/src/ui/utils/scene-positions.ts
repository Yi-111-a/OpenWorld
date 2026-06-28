// Live on-map character positions from the public scene hook (Phase 4 fix).
//
// /api/characters returns null x/y for most characters (they are anchored by
// location, not pixel coords), and client-side ambient wander is never synced
// to the server — so the React Query is the WRONG source for proximity. The
// Phaser sprites hold the real positions; `__WX_SCENE__.getCharacters()` exposes
// them as worldX/worldY (only for characters on the active map). Proximity reads
// these, falling back to any server x/y when the scene hook is unavailable (e.g.
// unit tests). Read-only public contract — no sprite/camera/scene internals.

export interface WorldPos {
  x: number;
  y: number;
}

interface SceneChar {
  id: string;
  worldX: number;
  worldY: number;
}

export function readSceneWorldPositions(): Map<string, WorldPos> {
  const out = new Map<string, WorldPos>();
  if (typeof window === "undefined") return out;
  const hook = (window as unknown as { __WX_SCENE__?: { getCharacters?: () => SceneChar[] } }).__WX_SCENE__;
  if (!hook?.getCharacters) return out;
  try {
    for (const c of hook.getCharacters()) {
      if (typeof c.worldX === "number" && typeof c.worldY === "number") {
        out.set(c.id, { x: c.worldX, y: c.worldY });
      }
    }
  } catch {
    /* hook threw — return what we have */
  }
  return out;
}

export function readActiveMapId(): string | null {
  if (typeof window === "undefined") return null;
  return (
    (window as unknown as { __WX_MAP__?: { activeMapId?: string | null } }).__WX_MAP__?.activeMapId ?? null
  );
}

export interface PositionedChar {
  mapId?: string | null;
  x?: number | null;
  y?: number | null;
}

/**
 * Effective world position + map for a character: prefer the live sprite
 * position (active map) and fall back to the server record. Returns null when
 * neither is known.
 */
export function resolveWorldPosition(
  id: string,
  queryChar: PositionedChar | undefined,
  scene: Map<string, WorldPos>,
  activeMapId: string | null,
): PositionedChar | null {
  const sp = scene.get(id);
  if (sp) return { mapId: activeMapId, x: sp.x, y: sp.y };
  if (queryChar) return { mapId: queryChar.mapId ?? null, x: queryChar.x ?? null, y: queryChar.y ?? null };
  return null;
}
