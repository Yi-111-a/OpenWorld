// server/src/api/player-dialogue-runner.ts
// WX-MOVE-REQ-006 — 玩家（被控角色）主动对邻近 AI 角色发起一次对话。
//
// 复用既有对话执行路径：DialogueGenerator 产生轮次/收尾（LLM 输出经其 schema 校验，
// 不直写库），收尾经 memoryManager 写入双方对话记忆，事件经 eventStore 落库。
// 守 WX-SEC-REQ-001：LLM 输出只作内容候选，权威写入走既有动作/持久化路径。

import type { DialogueGenerator } from "../simulation/dialogue-generator.js";
import type { WorldManager } from "../core/world-manager.js";
import type { CharacterManager } from "../core/character-manager.js";
import type { DialogueSession, SimulationEvent } from "../types/index.js";
import * as eventStore from "../store/event-store.js";
import { generateId } from "../utils/id-generator.js";

export interface PlayerDialogueDeps {
  dialogueGenerator: DialogueGenerator;
  worldManager: WorldManager;
  characterManager: CharacterManager;
}

export interface PlayerDialogueResult {
  conversationId: string;
  turns: { speaker: string; content: string }[];
  memoriesGenerated: Record<string, string>;
  events: SimulationEvent[];
}

export async function runPlayerDialogue(
  deps: PlayerDialogueDeps,
  initiatorId: string,
  targetId: string,
): Promise<PlayerDialogueResult> {
  const { dialogueGenerator, worldManager, characterManager } = deps;
  const gameTime = worldManager.getCurrentTime();
  const location = characterManager.getState(initiatorId).location;

  const session: DialogueSession = {
    id: generateId(),
    participants: [initiatorId, targetId],
    location,
    startedAt: gameTime,
    lastUpdatedAt: gameTime,
    status: "active",
    nextSpeaker: initiatorId,
    transcript: [],
    turnsThisTick: 0,
    totalTurns: 0,
    initiatorId,
    motivation: "玩家主动发起对话",
    tags: [],
  };

  // 一轮发话（既有路径）
  const generated = await dialogueGenerator.generateNextTurn({ session, gameTime });
  session.transcript.push(generated.turn);
  session.totalTurns += 1;
  session.tags = Array.from(new Set([...session.tags, ...generated.tags]));
  session.endReason = generated.endReason ?? "玩家对话自然结束";

  // 收尾：既有路径写入双方对话记忆并返回结果
  const result = await dialogueGenerator.finalizeDialogueSession({ session, gameTime });

  const speaker = generated.turn.speaker;
  const turnEvent: SimulationEvent = {
    id: generateId(),
    gameDay: gameTime.day,
    gameTick: gameTime.tick,
    type: "dialogue",
    actorId: speaker,
    targetId: session.participants.find((id) => id !== speaker),
    location,
    data: {
      conversationId: session.id,
      phase: "turn",
      turns: [generated.turn],
      turnIndexStart: 0,
      isFinal: false,
      participants: [...session.participants],
    },
    tags: [...session.tags, "player_initiated"],
  };

  const completeEvent: SimulationEvent = {
    id: generateId(),
    gameDay: gameTime.day,
    gameTick: gameTime.tick,
    type: "dialogue",
    actorId: result.participants[0],
    targetId: result.participants[1],
    location,
    data: {
      conversationId: session.id,
      phase: "complete",
      turns: result.turns,
      turnIndexStart: 0,
      isFinal: true,
      participants: result.participants,
      memoriesGenerated: result.memoriesGenerated,
      endReason: result.endReason,
    },
    tags: [...result.tags, "player_initiated"],
  };

  const events = [turnEvent, completeEvent];
  eventStore.appendEvents(events); // 事件落库（既有路径）

  return {
    conversationId: session.id,
    turns: result.turns,
    memoriesGenerated: result.memoriesGenerated,
    events,
  };
}
