import { WorldStatusCard } from "../components/hud/WorldStatusCard";
import { SystemControls } from "../components/hud/SystemControls";

// Always-on exploration HUD. Each anchor is pointer-events:none; the cards/
// buttons inside opt back into pointer-events:auto, so the map stays clickable
// through the gaps. (character-hud / quest-tracker / event-tab / tutorial slots
// are filled in Part 7.)
export function PersistentHudLayer() {
  return (
    <div className="wx-hud-layer" data-layer="persistent">
      <div className="wx-hud-anchor wx-hud-tl" data-slot="world-status">
        <WorldStatusCard />
      </div>
      <div className="wx-hud-anchor wx-hud-tr" data-slot="system-controls">
        <SystemControls />
      </div>
      <div className="wx-hud-anchor wx-hud-quest" data-slot="quest-tracker" />
      <div className="wx-hud-anchor wx-hud-bl" data-slot="character-hud" />
      <div className="wx-hud-anchor wx-hud-er" data-slot="event-tab" />
      <div className="wx-hud-anchor wx-hud-bc" data-slot="tutorial" />
    </div>
  );
}
