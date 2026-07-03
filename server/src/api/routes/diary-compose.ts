import { Router } from "express";

/**
 * WX-UX-REQ-003 — 确定性 NPC 日记（只读、零 LLM、零挂钟、零未播种随机）。
 *
 * 本文件是**纯函数层 + 路由工厂**：不 import appContext / store / 引擎，
 * 便于在离线单测里注入 fixtures 并做逐字节确定性断言。
 * 真实接线见同目录 `diary.ts`（读 memory-store / event-store / characterManager）。
 *
 * 日记 = 第一人称四节模板拼接：
 *   1) 作息完成情况（action_start/action_end 事件）
 *   2) 对话摘要（dialogue 事件按会话去重）
 *   3) 重要记忆（importance ≥ IMPORTANT_MEMORY_MIN 前 MAX_IMPORTANT_MEMORIES 条）
 *   4) 心情（当日记忆 emotionalValence 均值分档）
 * 全部排序均有确定性决胜（gameTick 升序 → id 字典序），保证同一世界状态输出逐字节一致。
 */

// —— 输入形状（结构兼容 server 的 MemoryEntry / SimulationEvent，但不依赖其模块）——

export interface DiaryMemoryInput {
  id: string;
  type: string;
  content: string;
  gameDay: number;
  gameTick: number;
  importance: number;
  emotionalValence: number;
}

export interface DiaryEventInput {
  id: string;
  type: string;
  actorId?: string;
  targetId?: string;
  gameDay: number;
  gameTick: number;
  /** 由 enrichEventTime 注入的 "HH:MM"；缺失时回退 `T<tick>`（同样确定性）。 */
  timeString?: string;
  data: Record<string, unknown>;
}

export interface DiarySection {
  id: "schedule" | "dialogue" | "memories" | "mood";
  title: string;
  lines: string[];
}

export interface DiaryResult {
  characterId: string;
  characterName: string;
  day: number;
  mood: string;
  counts: {
    actionsStarted: number;
    actionsCompleted: number;
    /** WX-UX-REQ-009：当日无匹配 action_start 的 action_end 数（跨日结束的事）。可选，向后兼容旧消费方。 */
    carriedOverFromYesterday?: number;
    conversations: number;
    importantMemories: number;
  };
  sections: DiarySection[];
  /** 四节拼成的完整第一人称日记文本（客户端直接渲染）。 */
  text: string;
}

export const IMPORTANT_MEMORY_MIN = 7;
export const MAX_IMPORTANT_MEMORIES = 3;
export const MAX_SCHEDULE_LINES = 8;
export const MAX_DIALOGUE_LINES = 6;
export const DIALOGUE_SNIPPET_LEN = 40;
export const MOOD_POSITIVE_MIN = 0.3;
export const MOOD_NEGATIVE_MAX = -0.3;

function timeLabel(e: DiaryEventInput): string {
  return e.timeString && e.timeString.length > 0 ? e.timeString : `T${e.gameTick}`;
}

function byTickThenId<T extends { gameTick: number; id: string }>(a: T, b: T): number {
  if (a.gameTick !== b.gameTick) return a.gameTick - b.gameTick;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** 事件是否与该角色相关（行动者/对象/对话发言人）。 */
export function eventTouchesCharacter(event: DiaryEventInput, characterId: string): boolean {
  if (event.actorId === characterId || event.targetId === characterId) return true;
  const turns = event.data?.turns;
  if (Array.isArray(turns)) {
    return turns.some(
      (turn) =>
        typeof turn === "object" &&
        turn !== null &&
        (turn as { speaker?: unknown }).speaker === characterId,
    );
  }
  return false;
}

/**
 * WX-UX-REQ-009 — 按 actionName 配对当日 action_start/action_end，得到语义一致的
 * 「着手 N 件 / 做完 M 件」（恒 completed <= started）与「延续了昨天的事」计数。
 *
 * 配对规则：每个 start 最多配一个晚于等于它（gameTick 更大或相等、且尚未被占用）的
 * 同 actionName 的 end；当日无法配对到 start 的 end 视为跨日延续（carriedOverFromYesterday）；
 * 当日未配到 end 的 start 视为仍在进行（计入 started，不计入 completed）。
 * 事件已按 gameTick 升序排序（调用方保证，composeDiary 内的 events 已排序）。
 */
export interface PairActionsResult {
  started: number;
  completed: number;
  carriedOverFromYesterday: number;
  /** 跨日延续事件里第一条（tick 最早）的动作名，供文案使用；无则 null。 */
  carriedOverActionName: string | null;
}

export function pairActions(events: DiaryEventInput[], characterId: string): PairActionsResult {
  const starts = events.filter((e) => e.type === "action_start" && e.actorId === characterId);
  const ends = events.filter((e) => e.type === "action_end" && e.actorId === characterId);

  const usedEndIds = new Set<string>();
  let completed = 0;

  for (const start of starts) {
    const name = actionLabel(start);
    const match = ends.find(
      (end) =>
        !usedEndIds.has(end.id) && actionLabel(end) === name && end.gameTick >= start.gameTick,
    );
    if (match) {
      usedEndIds.add(match.id);
      completed++;
    }
  }

  const carriedOver = ends.filter((e) => !usedEndIds.has(e.id)).sort(byTickThenId);

  return {
    started: starts.length,
    completed,
    carriedOverFromYesterday: carriedOver.length,
    carriedOverActionName: carriedOver.length > 0 ? actionLabel(carriedOver[0]) : null,
  };
}

function actionLabel(e: DiaryEventInput): string {
  const name = e.data?.actionName;
  if (typeof name === "string" && name.length > 0) return name;
  const action = e.data?.action;
  if (typeof action === "string" && action.length > 0) return action;
  return "手头的事";
}

function dialogueParticipants(event: DiaryEventInput): string[] {
  const fromData = Array.isArray(event.data?.participants)
    ? (event.data.participants as unknown[]).filter(
        (id): id is string => typeof id === "string" && id.length > 0,
      )
    : [];
  const fallback = [event.actorId, event.targetId].filter(
    (id): id is string => typeof id === "string" && id.length > 0,
  );
  return Array.from(new Set([...fromData, ...fallback]));
}

function conversationKey(event: DiaryEventInput): string {
  const cid = event.data?.conversationId;
  if (typeof cid === "string" && cid.length > 0) return cid;
  const participants = dialogueParticipants(event);
  if (participants.length > 0) return [...participants].sort().join("__");
  return event.id;
}

function firstTurnSnippet(events: DiaryEventInput[]): string {
  for (const e of events) {
    const turns = e.data?.turns;
    if (!Array.isArray(turns)) continue;
    for (const turn of turns) {
      const content = (turn as { content?: unknown })?.content;
      if (typeof content === "string" && content.length > 0) {
        return content.length > DIALOGUE_SNIPPET_LEN
          ? `${content.slice(0, DIALOGUE_SNIPPET_LEN)}…`
          : content;
      }
    }
  }
  return "";
}

export interface ComposeDiaryInput {
  characterId: string;
  characterName: string;
  day: number;
  /** 该角色当日记忆（compose 内部会再过滤 gameDay 并确定性排序）。 */
  memories: DiaryMemoryInput[];
  /** 当日全部事件（compose 内部按角色相关性过滤）。 */
  events: DiaryEventInput[];
  /** 角色 id → 显示名（缺失回退 id）。 */
  nameOf: (id: string) => string | undefined;
}

export function composeDiary(input: ComposeDiaryInput): DiaryResult {
  const { characterId, characterName, day } = input;
  const memories = input.memories
    .filter((m) => m.gameDay === day)
    .slice()
    .sort(byTickThenId);
  const events = input.events
    .filter((e) => e.gameDay === day && eventTouchesCharacter(e, characterId))
    .slice()
    .sort(byTickThenId);
  const nameOf = (id: string): string => input.nameOf(id) ?? id;

  // 1) 作息完成情况（WX-UX-REQ-009：按 actionName 当日配对 start/end，保证 completed <= started）
  const startedEvents = events.filter(
    (e) => e.type === "action_start" && e.actorId === characterId,
  );
  const pairing = pairActions(events, characterId);
  const scheduleLines: string[] = [];
  if (pairing.started === 0 && pairing.completed === 0 && pairing.carriedOverFromYesterday === 0) {
    scheduleLines.push("今天没有按点做什么正经事，就这么晃过去了。");
  } else {
    for (const e of startedEvents.slice(0, MAX_SCHEDULE_LINES)) {
      scheduleLines.push(`${timeLabel(e)}，我开始${actionLabel(e)}。`);
    }
    scheduleLines.push(`这一天我着手了 ${pairing.started} 件事，做完了 ${pairing.completed} 件。`);
    if (pairing.carriedOverFromYesterday > 0 && pairing.carriedOverActionName) {
      scheduleLines.push(`昨天的「${pairing.carriedOverActionName}」今天才算结束。`);
    }
  }

  // 2) 对话摘要（按会话去重，首现 tick 排序）
  const dialogues = events.filter((e) => e.type === "dialogue");
  const byConversation = new Map<string, DiaryEventInput[]>();
  for (const e of dialogues) {
    const key = conversationKey(e);
    const list = byConversation.get(key) ?? [];
    list.push(e);
    byConversation.set(key, list);
  }
  const conversations = Array.from(byConversation.entries()).sort((a, b) => {
    const ea = a[1][0];
    const eb = b[1][0];
    const tickCmp = byTickThenId(ea, eb);
    if (tickCmp !== 0) return tickCmp;
    return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
  });
  const dialogueLines: string[] = [];
  if (conversations.length === 0) {
    dialogueLines.push("今天没和谁说上话。");
  } else {
    for (const [, convEvents] of conversations.slice(0, MAX_DIALOGUE_LINES)) {
      const first = convEvents[0];
      const partnerId = dialogueParticipants(first).find((id) => id !== characterId);
      const partner = partnerId ? nameOf(partnerId) : "路过的人";
      const snippet = firstTurnSnippet(convEvents);
      dialogueLines.push(
        snippet.length > 0
          ? `${timeLabel(first)}，我和${partner}聊了几句：「${snippet}」`
          : `${timeLabel(first)}，我和${partner}聊了几句。`,
      );
    }
  }

  // 3) 重要记忆：importance 降序 → tick 升序 → id 字典序，取前 N
  const important = memories
    .filter((m) => m.importance >= IMPORTANT_MEMORY_MIN)
    .slice()
    .sort((a, b) => {
      if (a.importance !== b.importance) return b.importance - a.importance;
      return byTickThenId(a, b);
    })
    .slice(0, MAX_IMPORTANT_MEMORIES);
  const memoryLines =
    important.length === 0
      ? ["没什么特别值得记住的。"]
      : important.map((m) => `我记得：${m.content}`);

  // 4) 心情：当日记忆 valence 均值分档（无记忆 → 平静）
  let mood = "心情平静";
  if (memories.length > 0) {
    const avg = memories.reduce((sum, m) => sum + m.emotionalValence, 0) / memories.length;
    if (avg > MOOD_POSITIVE_MIN) mood = "心情不错";
    else if (avg < MOOD_NEGATIVE_MAX) mood = "心情低落";
  }
  const moodLines = [`合上日记的时候，我${mood}。`];

  const sections: DiarySection[] = [
    { id: "schedule", title: "作息", lines: scheduleLines },
    { id: "dialogue", title: "对话", lines: dialogueLines },
    { id: "memories", title: "记着的事", lines: memoryLines },
    { id: "mood", title: "心情", lines: moodLines },
  ];

  const text = [
    `第${day}天 · ${characterName}的日记`,
    ...sections.map((s) => `【${s.title}】\n${s.lines.join("\n")}`),
  ].join("\n\n");

  return {
    characterId,
    characterName,
    day,
    mood,
    counts: {
      actionsStarted: pairing.started,
      actionsCompleted: pairing.completed,
      carriedOverFromYesterday: pairing.carriedOverFromYesterday,
      conversations: conversations.length,
      importantMemories: important.length,
    },
    sections,
    text,
  };
}

// —— 路由工厂（依赖注入，单测用 supertest 直接挂）——

export interface DiaryRouterDeps {
  /** 未知角色返回 null → 404。 */
  getCharacterName(characterId: string): string | null;
  getCurrentDay(): number;
  getMemoriesForDay(characterId: string, day: number): DiaryMemoryInput[];
  /** 当日全部事件（角色相关性由 compose 过滤）。 */
  getEventsForDay(day: number): DiaryEventInput[];
  nameOf(characterId: string): string | undefined;
}

export function createDiaryRouter(deps: DiaryRouterDeps): Router {
  const router = Router();

  // GET /:characterId?day=N — 只读，确定性
  router.get("/:characterId", (req, res) => {
    const characterId = req.params.characterId;
    const characterName = deps.getCharacterName(characterId);
    if (characterName === null) {
      res.status(404).json({ error: `Character not found: ${characterId}` });
      return;
    }

    let day = deps.getCurrentDay();
    const rawDay = req.query.day;
    if (rawDay !== undefined) {
      if (typeof rawDay !== "string" || !/^\d+$/.test(rawDay) || Number(rawDay) < 1) {
        res.status(400).json({ error: "day must be a positive integer" });
        return;
      }
      day = Number(rawDay);
    }

    const result = composeDiary({
      characterId,
      characterName,
      day,
      memories: deps.getMemoriesForDay(characterId, day),
      events: deps.getEventsForDay(day),
      nameOf: deps.nameOf,
    });
    res.json(result);
  });

  return router;
}
