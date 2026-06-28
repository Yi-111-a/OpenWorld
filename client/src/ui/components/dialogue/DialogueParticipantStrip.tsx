import { DialoguePortrait } from "./DialoguePortrait";
import type { DialogueParticipant } from "../../dialogue/dialogue-types";

// Low-key strip of all participants for multi-speaker (story) dialogues. The
// current speaker is highlighted; others are dimmed. Ordinary two-person
// conversations render nothing (the main portrait already shows the speaker).
export function DialogueParticipantStrip({
  participants,
  currentSpeakerId,
}: {
  participants: DialogueParticipant[];
  currentSpeakerId: string | null;
}) {
  if (participants.length <= 2) return null;
  return (
    <div className="wx-dlg-strip" data-testid="dialogue-strip">
      {participants.map((p) => (
        <DialoguePortrait
          key={p.characterId ?? p.name}
          characterId={p.characterId}
          name={p.name}
          portraitUrl={p.portraitUrl}
          sizePx={48}
          dim={p.characterId !== currentSpeakerId}
        />
      ))}
    </div>
  );
}
