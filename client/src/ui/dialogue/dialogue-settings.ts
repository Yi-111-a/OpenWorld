import type { DialogueTextSpeed } from "./dialogue-types";

// Local dialogue preferences (Phase 4). Only text speed for now; a full settings
// page is out of scope. Persisted under a single versioned key.

const KEY = "worldx.ui.dialogue.v1";
const VALID: ReadonlySet<string> = new Set(["slow", "normal", "fast", "instant"]);

export function readDialogueTextSpeed(): DialogueTextSpeed {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { speed?: string };
      if (parsed.speed && VALID.has(parsed.speed)) return parsed.speed as DialogueTextSpeed;
    }
  } catch {
    /* unavailable / malformed → default */
  }
  return "normal";
}

export function writeDialogueTextSpeed(speed: DialogueTextSpeed): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ speed }));
  } catch {
    /* ignore */
  }
}
