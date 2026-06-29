// server/src/api/player-dialogue-runner.ts
// WX-MOVE-REQ-006 / WX-MOVE-REQ-007 — 玩家（被控角色）主动对邻近 AI 角色发起对话。
//
// 自由多轮聊天（WX-MOVE-REQ-007）：不再「一句开场即收尾」，而是
//   startPlayerDialogue → 建持久会话 + 目标 NPC 先开口（不收尾）
//   sayInPlayerDialogue → 追加玩家原文轮 + NPC 回话轮（turn 索引连续递增）
//   endPlayerDialogue   → finalizeDialogueSession 写双方记忆 + 落 complete 事件 + 删会话（幂等）
//
// 复用既有对话执行路径：DialogueGenerator 产生轮次/收尾（LLM 输出经其 schema 校验，
// 不直写库），收尾经 memoryManager 写入双方对话记忆，事件经 eventStore 落库。
// 守 WX-SEC-REQ-001：LLM 输出只作内容候选，权威写入走既有动作/持久化路径。
// 玩家文本原文入库（仅 trim + 截断 ≤500），不经 AI 改写。

import type { DialogueGenerator } from "../simulation/dialogue-generator.js";
import type { WorldManager } from "../core/world-manager.js";
import type { CharacterManager } from "../core/character-manager.js";
import type {
  DialogueSession,
  DialogueTurn,
  GameTime,
  SimulationEvent,
} from "../types/index.js";
import * as eventStore from "../store/event-store.js";
import * as playerDialogueSessions from "../services/player-dialogue-sessions.js";
import { generateId } from "../utils/id-generator.js";

/** 玩家单条消息长度上限（超出截断；原文不被 AI 改写）。 */
export const MAX_PLAYER_MESSAGE_LENGTH = 500;

export interface PlayerDialogueDeps {
  dialogueGenerator: DialogueGenerator;
  worldManager: WorldManager;
  characterManager: CharacterManager;
}

/** start / say 的成功返回：新增的轮次 + 对应事件 + 是否已收尾（多轮中恒 false）。 */
export interface PlayerDialogueTurnResult {
  conversationId: string;
  turns: DialogueTurn[];
  events: SimulationEvent[];
  done: false;
}

/** say 的结果（含校验失败的结构化 code，便于端点映射 HTTP）。 */
export type SayOutcome =
  | (PlayerDialogueTurnResult & { ok: true })
  | { ok: false; code: "dialogue_expired" | "bad_request" };

/** end 的结果（幂等：会话不存在也算成功收尾）。 */
export interface PlayerDialogueEndResult {
  ok: true;
  done: true;
  conversationId: string;
  memoriesGenerated: Record<string, string>;
  events: SimulationEvent[];
}

/** runPlayerDialogue（兼容旧单次往返）返回。 */
export interface PlayerDialogueResult {
  conversationId: string;
  turns: DialogueTurn[];
  memoriesGenerated: Record<string, string>;
  events: SimulationEvent[];
}

/**
 * 构造一个「轮次」对话事件。`actorId` 固定为会话发起者（被控角色）、`targetId` 为对方 NPC，
 * 保持会话发起者/目标在客户端适配器中稳定；逐轮真正说话者写在 `data.turns[].speaker`。
 */
function buildTurnEvent(
  session: DialogueSession,
  turns: DialogueTurn[],
  turnIndexStart: number,
  gameTime: GameTime,
  location: string,
): SimulationEvent {
  const [initiatorId, targetId] = session.participants;
  return {
    id: generateId(),
    gameDay: gameTime.day,
    gameTick: gameTime.tick,
    type: "dialogue",
    actorId: initiatorId,
    targetId,
    location,
    data: {
      conversationId: session.id,
      phase: "turn",
      turns,
      turnIndexStart,
      isFinal: false,
      participants: [...session.participants],
    },
    tags: Array.from(new Set([...session.tags, "player_initiated"])),
  };
}

/**
 * 发起一次玩家对话：建持久会话，目标 NPC 先开口（nextSpeaker=target），落开场对话事件。
 * 不收尾、不写记忆——后续由 say 续接、由 end 收尾。
 */
export async function startPlayerDialogue(
  deps: PlayerDialogueDeps,
  initiatorId: string,
  targetId: string,
  now: number = Date.now(),
): Promise<PlayerDialogueTurnResult> {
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
    nextSpeaker: targetId, // 目标 NPC 先招呼一句
    transcript: [],
    turnsThisTick: 0,
    totalTurns: 0,
    initiatorId,
    motivation: "玩家主动发起对话",
    tags: [],
  };

  const generated = await dialogueGenerator.generateNextTurn({ session, gameTime });
  const turnIndexStart = session.totalTurns; // 0
  session.transcript.push(generated.turn);
  session.totalTurns += 1;
  session.tags = Array.from(new Set([...session.tags, ...generated.tags]));
  session.nextSpeaker = initiatorId; // 轮到玩家
  session.lastUpdatedAt = gameTime;

  playerDialogueSessions.createSession(session, now);

  const turnEvent = buildTurnEvent(session, [generated.turn], turnIndexStart, gameTime, location);
  eventStore.appendEvents([turnEvent]); // 事件落库（既有路径），满足 talk 任务「已对话」

  return { conversationId: session.id, turns: [generated.turn], events: [turnEvent], done: false };
}

/**
 * 玩家在进行中的会话里说一句：追加玩家原文轮 + 生成 NPC 回话轮，turn 索引相对开场连续递增。
 * 会话不存在/过期 → code:"dialogue_expired"；空消息或非会话参与者 → code:"bad_request"。
 */
export async function sayInPlayerDialogue(
  deps: PlayerDialogueDeps,
  conversationId: string,
  characterId: string,
  message: string,
  now: number = Date.now(),
): Promise<SayOutcome> {
  const session = playerDialogueSessions.getSession(conversationId, now);
  if (!session) return { ok: false, code: "dialogue_expired" };

  const trimmed = message.trim().slice(0, MAX_PLAYER_MESSAGE_LENGTH);
  if (trimmed.length === 0) return { ok: false, code: "bad_request" };
  if (!session.participants.includes(characterId)) return { ok: false, code: "bad_request" };

  const { dialogueGenerator, worldManager } = deps;
  const gameTime = worldManager.getCurrentTime();
  const location = session.location;
  const npcId = session.participants.find((id) => id !== characterId)!;

  // 玩家原文轮（不经 LLM 改写）。
  const playerTurn: DialogueTurn = { speaker: characterId, content: trimmed };
  const turnIndexStart = session.totalTurns;
  session.transcript.push(playerTurn);
  session.totalTurns += 1;

  // NPC 回话轮（既有生成路径；nextSpeaker=NPC）。
  session.nextSpeaker = npcId;
  const generated = await dialogueGenerator.generateNextTurn({ session, gameTime });
  session.transcript.push(generated.turn);
  session.totalTurns += 1;
  session.tags = Array.from(new Set([...session.tags, ...generated.tags]));
  session.nextSpeaker = characterId;
  session.lastUpdatedAt = gameTime;

  playerDialogueSessions.touchSession(conversationId, now);

  const turns = [playerTurn, generated.turn];
  const event = buildTurnEvent(session, turns, turnIndexStart, gameTime, location);
  eventStore.appendEvents([event]);

  return { ok: true, conversationId: session.id, turns, events: [event], done: false };
}

/**
 * 收尾一次玩家对话：经既有 finalizeDialogueSession 写双方对话记忆、落 complete 事件、删会话。
 * 幂等：会话不存在（已结束/过期）也返回成功收尾。
 */
export async function endPlayerDialogue(
  deps: PlayerDialogueDeps,
  conversationId: string,
  now: number = Date.now(),
): Promise<PlayerDialogueEndResult> {
  const session = playerDialogueSessions.getSession(conversationId, now);
  if (!session) {
    return { ok: true, done: true, conversationId, memoriesGenerated: {}, events: [] };
  }

  const { dialogueGenerator, worldManager } = deps;
  const gameTime = worldManager.getCurrentTime();
  const location = session.location;
  session.endReason = session.endReason ?? "玩家结束对话";

  const result = await dialogueGenerator.finalizeDialogueSession({ session, gameTime });

  const [initiatorId, targetId] = session.participants;
  const completeEvent: SimulationEvent = {
    id: generateId(),
    gameDay: gameTime.day,
    gameTick: gameTime.tick,
    type: "dialogue",
    actorId: initiatorId,
    targetId,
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
    tags: Array.from(new Set([...result.tags, "player_initiated"])),
  };
  eventStore.appendEvents([completeEvent]);

  playerDialogueSessions.deleteSession(conversationId);

  return {
    ok: true,
    done: true,
    conversationId: session.id,
    memoriesGenerated: result.memoriesGenerated,
    events: [completeEvent],
  };
}

/**
 * 兼容旧的单次往返（WX-MOVE-REQ-006）：start → end 立即收尾，返回合并结果。
 * 现有玩家主动对话往返测试与早期调用方继续可用；新的多轮聊天走 start/say/end。
 */
export async function runPlayerDialogue(
  deps: PlayerDialogueDeps,
  initiatorId: string,
  targetId: string,
): Promise<PlayerDialogueResult> {
  const start = await startPlayerDialogue(deps, initiatorId, targetId);
  const end = await endPlayerDialogue(deps, start.conversationId);
  return {
    conversationId: start.conversationId,
    turns: start.turns,
    memoriesGenerated: end.memoriesGenerated,
    events: [...start.events, ...end.events],
  };
}
