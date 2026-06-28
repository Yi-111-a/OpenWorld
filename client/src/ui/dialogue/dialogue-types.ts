// Normalized dialogue domain types (Phase 4). UI components consume ONLY these
// — never raw eventBus / API payloads (that translation lives in
// dialogue-adapter.ts). Fields map to real server payloads; anything the server
// does not provide is null/optional, never fabricated.

export type DialogueKind =
  | "player_active"
  | "npc_ambient"
  | "story"
  | "quest_offer"
  | "quest_complete"
  | "merchant_intro"
  | "combat_intro"
  | "system";

/** Kinds that take over the bottom DialogueBox + dialogue input mode. */
export const ACTIVE_DIALOGUE_KINDS: ReadonlySet<DialogueKind> = new Set<DialogueKind>([
  "player_active",
  "story",
  "quest_offer",
  "quest_complete",
  "merchant_intro",
  "combat_intro",
]);

export type DialogueSource =
  | "player_dialogue_result"
  | "dialogue_event"
  | "story_event"
  | "legacy";

export type DialogueStatus =
  | "opening"
  | "active"
  | "awaiting_choice"
  | "completing"
  | "closed"
  | "error";

export type DialogueTextSpeed = "slow" | "normal" | "fast" | "instant";

export interface DialogueParticipant {
  characterId: string | null;
  name: string;
  portraitUrl?: string | null;
  role?: string | null;
}

export interface DialogueTurn {
  id: string;
  speakerId: string | null;
  speakerName: string;
  text: string;
  emotion?: string | null;
  portraitUrl?: string | null;
}

export type DialogueAction =
  | { type: "continue" }
  | { type: "close" }
  | { type: "open_shop"; npcId: string }
  | { type: "show_quest_offer"; questId: string }
  | { type: "accept_quest"; questId: string }
  | { type: "complete_quest"; questId: string }
  | { type: "attack"; targetId: string }
  | { type: "custom"; actionId: string };

export interface DialogueOption {
  id: string;
  label: string;
  enabled: boolean;
  action: DialogueAction;
}

export interface DialogueContext {
  vendorId?: string;
  questId?: string;
  combatTargetId?: string;
  returnMode?: "character_selected" | "exploring";
}

export interface DialogueSession {
  id: string;
  kind: DialogueKind;
  source: DialogueSource;
  initiatorId: string | null;
  targetId: string | null;
  participants: DialogueParticipant[];
  turns: DialogueTurn[];
  currentTurnIndex: number;
  status: DialogueStatus;
  options: DialogueOption[];
  startedAt: number;
  gameDay?: number;
  gameTick?: number;
  fingerprint: string;
  /** True once a terminal (complete/result.ok) signal for this session arrived,
   * so advancing past the last turn ends the session. */
  allTurnsReceived: boolean;
  context?: DialogueContext;
}

/** A normalized dialogue event ready to open/extend a session. */
export interface NormalizedDialogue {
  conversationId: string;
  kind: DialogueKind;
  source: DialogueSource;
  initiatorId: string | null;
  targetId: string | null;
  participants: DialogueParticipant[];
  turns: DialogueTurn[];
  turnIndexStart: number;
  isFinal: boolean;
  gameDay?: number;
  gameTick?: number;
  fingerprint: string;
  context?: DialogueContext;
}
