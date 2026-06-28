import type { HudLegacyActions } from "./hud-legacy-actions";

// Always-on exploration HUD. Each anchor is pointer-events:none; the cards/
// buttons inside opt back into pointer-events:auto, so the map stays clickable
// through the gaps. Anchored regions are filled in by later parts (Part 6/7).
export function PersistentHudLayer(_props: { legacyActions: HudLegacyActions }) {
  return (
    <div className="wx-hud-layer" data-layer="persistent">
      <div className="wx-hud-anchor wx-hud-tl" data-slot="world-status" />
      <div className="wx-hud-anchor wx-hud-tr" data-slot="system-controls" />
      <div className="wx-hud-anchor wx-hud-quest" data-slot="quest-tracker" />
      <div className="wx-hud-anchor wx-hud-bl" data-slot="character-hud" />
      <div className="wx-hud-anchor wx-hud-er" data-slot="event-tab" />
      <div className="wx-hud-anchor wx-hud-bc" data-slot="tutorial" />
    </div>
  );
}
