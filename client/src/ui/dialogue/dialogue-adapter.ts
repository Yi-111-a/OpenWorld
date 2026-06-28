// The ONLY place that understands raw eventBus / API dialogue payloads (Phase
// 4). Classifies a dialogue event (player_active vs npc_ambient) and normalizes
// it into the NormalizedDialogue shape the session model + UI consume. Pure —
// callers inject name/portrait resolvers + the pending F-interaction token.

import type { SimulationEvent, DialogueEventData } from "../../types/api";
import type {
  DialogueKind,
  DialogueParticipant,
  DialogueSource,
  DialogueTurn,
  NormalizedDialogue,
} from "./dialogue-types";
import { computeFingerprint } from "./dialogue-fingerprint";

/** Resolve a character id → display name + role (from the characters Query). */
export type NameResolver = (id: string | null) => { name: string; role?: string | null };
/** Resolve a character id → portrait URL when one exists (else null). */
export type PortraitResolver = (id: string | null) => string | null;

export interface PendingInteraction {
  token: string;
  initiatorId: string;
  targetId: string;
  at: number;
}

function dialogueData(event: SimulationEvent): DialogueEventData | null {
  const d = event.data as DialogueEventData | undefined;
  if (!d || !d.conversationId || !Array.isArray(d.turns)) return null;
  return d;
}

function eventTags(event: SimulationEvent): string[] {
  return (event as unknown as { tags?: string[] }).tags ?? [];
}

function participantsMatch(a: (string | null)[], b: (string | null)[]): boolean {
  const sa = a.filter(Boolean).sort();
  const sb = b.filter(Boolean).sort();
  return sa.length === sb.length && sa.every((v, i) => v === sb[i]);
}

/**
 * Decide whether a dialogue event is the player's active conversation or an
 * ambient NPC one. Player is identified by the `player_initiated` runtime tag
 * OR by matching the pending F-interaction's (initiator,target) pair.
 */
export function classifyDialogueEvent(
  event: SimulationEvent,
  pending: PendingInteraction | null,
): DialogueKind {
  const data = dialogueData(event);
  if (!data) return "npc_ambient";

  if (eventTags(event).includes("player_initiated")) return "player_active";

  if (pending) {
    const pair = [pending.initiatorId, pending.targetId];
    if (participantsMatch(data.participants ?? [], pair)) return "player_active";
  }
  return "npc_ambient";
}

export interface AdaptOptions {
  source: DialogueSource;
  kind: DialogueKind;
  resolveName: NameResolver;
  resolvePortrait?: PortraitResolver;
}

/** Normalize a raw dialogue event into a NormalizedDialogue (null if malformed). */
export function adaptDialogueEvent(
  event: SimulationEvent,
  opts: AdaptOptions,
): NormalizedDialogue | null {
  const data = dialogueData(event);
  if (!data) return null;
  const { resolveName, resolvePortrait } = opts;

  const participantIds =
    data.participants && data.participants.length
      ? data.participants
      : [event.actorId ?? null, event.targetId ?? null].filter(Boolean) as string[];

  const participants: DialogueParticipant[] = participantIds.map((id) => {
    const meta = resolveName(id);
    return {
      characterId: id,
      name: meta.name,
      role: meta.role ?? null,
      portraitUrl: resolvePortrait ? resolvePortrait(id) : null,
    };
  });

  const turns: DialogueTurn[] = data.turns.map((turn, idx) => {
    const speakerMeta = resolveName(turn.speaker);
    return {
      id: `${data.conversationId}:${data.turnIndexStart + idx}`,
      speakerId: turn.speaker || null,
      speakerName: speakerMeta.name,
      text: turn.content ?? "",
      emotion: null,
      portraitUrl: resolvePortrait ? resolvePortrait(turn.speaker) : null,
    };
  });

  const initiatorId = event.actorId ?? participantIds[0] ?? null;
  const targetId =
    event.targetId ?? participantIds.find((id) => id !== initiatorId) ?? null;

  const fingerprint = computeFingerprint({
    source: opts.source,
    conversationId: data.conversationId,
    initiatorId,
    targetId,
    participants: participantIds,
    gameDay: event.gameDay,
    gameTick: event.gameTick,
    firstTurnText: data.turns[0]?.content,
  });

  return {
    conversationId: data.conversationId,
    kind: opts.kind,
    source: opts.source,
    initiatorId,
    targetId,
    participants,
    turns,
    turnIndexStart: data.turnIndexStart,
    isFinal: data.isFinal || data.phase === "complete",
    gameDay: event.gameDay,
    gameTick: event.gameTick,
    fingerprint,
  };
}
