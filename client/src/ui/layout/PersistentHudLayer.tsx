import { WorldStatusCard } from "../components/hud/WorldStatusCard";
import { SystemControls } from "../components/hud/SystemControls";
import { ControlledCharacterHud } from "../components/hud/ControlledCharacterHud";
import { QuestTracker } from "../components/hud/QuestTracker";
import { EventFeedButton } from "../components/hud/EventFeedButton";
import { TutorialHint } from "../components/hud/TutorialHint";

// Always-on exploration HUD. Each anchor is pointer-events:none; the cards/
// buttons inside opt back into pointer-events:auto, so the map stays clickable
// through the gaps.
export function PersistentHudLayer() {
  return (
    <div className="wx-hud-layer" data-layer="persistent">
      <div className="wx-hud-anchor wx-hud-tl" data-slot="world-status">
        <WorldStatusCard />
      </div>
      <div className="wx-hud-anchor wx-hud-tr" data-slot="system-controls">
        <SystemControls />
      </div>
      <div className="wx-hud-anchor wx-hud-quest" data-slot="quest-tracker">
        <QuestTracker />
      </div>
      <div className="wx-hud-anchor wx-hud-bl" data-slot="character-hud">
        <ControlledCharacterHud />
      </div>
      <div className="wx-hud-anchor wx-hud-er" data-slot="event-tab">
        <EventFeedButton />
      </div>
      <div className="wx-hud-anchor wx-hud-bc" data-slot="tutorial">
        <TutorialHint />
      </div>
    </div>
  );
}
