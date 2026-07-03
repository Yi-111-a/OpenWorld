import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import request from "supertest";
import { initDatabase, closeDb } from "../server/src/store/db.js";
import * as memoryStore from "../server/src/store/memory-store.js";
import * as eventStore from "../server/src/store/event-store.js";
import {
  composeDiary,
  createDiaryRouter,
  eventTouchesCharacter,
  pairActions,
  type DiaryEventInput,
  type DiaryMemoryInput,
  type DiaryRouterDeps,
} from "../server/src/api/routes/diary-compose.js";
import type { MemoryEntry, SimulationEvent } from "../server/src/types/index.js";

// WX-UX-REQ-003 / WX-UX-TEST-003 —— 确定性 NPC 日记端点：
// 固定 fixtures（内存 SQLite 播种记忆+事件）→ 四节内容/排序断言、
// 逐字节确定性断言、参数校验（400/404）、只读断言（行数不变）。

const NAMES: Record<string, string> = { npc_1: "老周", npc_2: "苏姐" };

function makeMemory(partial: Partial<MemoryEntry> & { id: string }): MemoryEntry {
  return {
    characterId: "npc_1",
    type: "observation",
    content: "（空）",
    gameDay: 1,
    gameTick: 0,
    importance: 5,
    emotionalValence: 0,
    emotionalIntensity: 0.5,
    relatedCharacters: [],
    relatedLocation: "",
    relatedObjects: [],
    tags: [],
    decayFactor: 1,
    accessCount: 0,
    isLongTerm: false,
    ...partial,
  } as MemoryEntry;
}

function makeEvent(partial: Partial<SimulationEvent> & { id: string }): SimulationEvent {
  return {
    gameDay: 1,
    gameTick: 0,
    type: "movement",
    location: "main_area",
    data: {},
    tags: [],
    ...partial,
  } as SimulationEvent;
}

function buildDeps(currentDay: number): DiaryRouterDeps {
  return {
    getCharacterName: (id) => NAMES[id] ?? null,
    getCurrentDay: () => currentDay,
    getMemoriesForDay: (id, day) =>
      memoryStore
        .getMemoriesByCharacter(id)
        .filter((m) => m.gameDay === day)
        .map((m) => ({
          id: m.id,
          type: m.type,
          content: m.content,
          gameDay: m.gameDay,
          gameTick: m.gameTick,
          importance: m.importance,
          emotionalValence: m.emotionalValence,
        })),
    getEventsForDay: (day) =>
      eventStore.queryEvents({ fromDay: day, toDay: day }).map((e) => ({
        id: e.id,
        type: e.type,
        actorId: e.actorId,
        targetId: e.targetId,
        gameDay: e.gameDay,
        gameTick: e.gameTick,
        data: e.data ?? {},
      })),
    nameOf: (id) => NAMES[id],
  };
}

let app: express.Express;

beforeAll(() => {
  initDatabase(":memory:");

  // —— fixtures：npc_1 第 1 天 ——
  eventStore.appendEvents([
    makeEvent({ id: "e-act-start", type: "action_start", actorId: "npc_1", gameTick: 2, data: { actionName: "开酒馆门" } }),
    makeEvent({ id: "e-move", type: "movement", actorId: "npc_1", gameTick: 3, data: {} }),
    makeEvent({ id: "e-act-end", type: "action_end", actorId: "npc_1", gameTick: 6, data: { actionName: "开酒馆门" } }),
    makeEvent({
      id: "e-dlg-1",
      type: "dialogue",
      actorId: "npc_2",
      targetId: "npc_1",
      gameTick: 10,
      data: {
        conversationId: "c1",
        participants: ["npc_1", "npc_2"],
        turns: [{ speaker: "npc_2", content: "老周，今晚酒馆见。" }],
      },
    }),
    makeEvent({
      id: "e-dlg-2",
      type: "dialogue",
      actorId: "npc_2",
      targetId: "npc_1",
      gameTick: 11,
      data: {
        conversationId: "c1",
        participants: ["npc_1", "npc_2"],
        turns: [{ speaker: "npc_1", content: "好，我备着酒。" }],
      },
    }),
    // 与 npc_1 无关的事件 → 不应进入其日记
    makeEvent({ id: "e-other", type: "action_start", actorId: "npc_2", gameTick: 20, data: { actionName: "摆摊" } }),
  ]);
  memoryStore.insertMemories([
    makeMemory({ id: "m-imp", gameTick: 10, importance: 8, emotionalValence: 0.6, content: "苏姐约我今晚在酒馆碰头" }),
    makeMemory({ id: "m-low", gameTick: 4, importance: 3, emotionalValence: 0.2, content: "早上店里没什么客人" }),
    makeMemory({ id: "m-day2", gameDay: 2, gameTick: 1, importance: 9, emotionalValence: -0.8, content: "昨晚的事让我心里发沉" }),
  ]);

  app = express();
  app.use("/api/diary", createDiaryRouter(buildDeps(1)));
});

afterAll(() => {
  closeDb();
});

describe("GET /api/diary/:characterId —— 四节内容", () => {
  it("作息/对话/重要记忆/心情 四节齐全且符合模板", async () => {
    const res = await request(app).get("/api/diary/npc_1?day=1");
    expect(res.status).toBe(200);
    const body = res.body;

    expect(body.characterId).toBe("npc_1");
    expect(body.characterName).toBe("老周");
    expect(body.day).toBe(1);
    expect(body.counts).toEqual({
      actionsStarted: 1,
      actionsCompleted: 1,
      carriedOverFromYesterday: 0,
      conversations: 1,
      importantMemories: 1,
    });

    const sectionIds = body.sections.map((s: { id: string }) => s.id);
    expect(sectionIds).toEqual(["schedule", "dialogue", "memories", "mood"]);

    const schedule = body.sections[0].lines.join("\n");
    expect(schedule).toContain("我开始开酒馆门");
    expect(schedule).toContain("着手了 1 件事，做完了 1 件");
    expect(schedule).not.toContain("摆摊"); // 他人事件不串味

    const dialogue = body.sections[1].lines.join("\n");
    expect(dialogue).toContain("苏姐");
    expect(dialogue).toContain("老周，今晚酒馆见。");
    expect(body.sections[1].lines).toHaveLength(1); // 同会话去重为 1 条

    expect(body.sections[2].lines).toEqual(["我记得：苏姐约我今晚在酒馆碰头"]);

    // valence 均值 (0.6+0.2)/2 = 0.4 > 0.3 → 心情不错
    expect(body.mood).toBe("心情不错");
    expect(body.sections[3].lines[0]).toContain("心情不错");

    expect(body.text).toContain("第1天 · 老周的日记");
  });

  it("day 缺省用当前游戏日（=1）", async () => {
    const withDay = await request(app).get("/api/diary/npc_1?day=1");
    const withoutDay = await request(app).get("/api/diary/npc_1");
    expect(withoutDay.status).toBe(200);
    expect(withoutDay.text).toBe(withDay.text);
  });

  it("无数据日输出固定空日记模板（非报错），负面记忆日心情低落", async () => {
    const res = await request(app).get("/api/diary/npc_1?day=2");
    expect(res.status).toBe(200);
    expect(res.body.sections[0].lines[0]).toContain("今天没有按点做什么正经事");
    expect(res.body.sections[1].lines[0]).toContain("今天没和谁说上话");
    // day2 只有 valence -0.8 的记忆 → 低落；importance 9 → 进重要记忆
    expect(res.body.mood).toBe("心情低落");
    expect(res.body.sections[2].lines).toEqual(["我记得：昨晚的事让我心里发沉"]);

    const res3 = await request(app).get("/api/diary/npc_2?day=3");
    expect(res3.status).toBe(200);
    expect(res3.body.mood).toBe("心情平静");
    expect(res3.body.sections[2].lines).toEqual(["没什么特别值得记住的。"]);
  });
});

describe("确定性 + 只读", () => {
  it("同一世界状态两次调用输出逐字节相同", async () => {
    const r1 = await request(app).get("/api/diary/npc_1?day=1");
    const r2 = await request(app).get("/api/diary/npc_1?day=1");
    expect(r1.text).toBe(r2.text);
  });

  it("调用前后 memories/events 行数不变（只读）", async () => {
    const eventsBefore = eventStore.countEvents();
    const memsBefore = memoryStore.getMemoriesByCharacter("npc_1").length;
    await request(app).get("/api/diary/npc_1?day=1");
    await request(app).get("/api/diary/npc_1?day=2");
    expect(eventStore.countEvents()).toBe(eventsBefore);
    expect(memoryStore.getMemoriesByCharacter("npc_1").length).toBe(memsBefore);
  });
});

describe("参数校验", () => {
  it("day 非正整数 → 400", async () => {
    for (const bad of ["0", "-1", "abc", "1.5"]) {
      const res = await request(app).get(`/api/diary/npc_1?day=${bad}`);
      expect(res.status).toBe(400);
    }
  });

  it("未知角色 → 404", async () => {
    const res = await request(app).get("/api/diary/nobody?day=1");
    expect(res.status).toBe(404);
  });
});

describe("composeDiary 纯函数（排序决胜与阈值）", () => {
  const noMem: DiaryMemoryInput[] = [];
  const noEvt: DiaryEventInput[] = [];
  const nameOf = (id: string) => NAMES[id];

  it("重要记忆并列时按 tick 升序 → id 字典序决胜，最多 3 条", () => {
    const memories: DiaryMemoryInput[] = [
      { id: "b", type: "observation", content: "B", gameDay: 1, gameTick: 5, importance: 8, emotionalValence: 0 },
      { id: "a", type: "observation", content: "A", gameDay: 1, gameTick: 5, importance: 8, emotionalValence: 0 },
      { id: "c", type: "observation", content: "C", gameDay: 1, gameTick: 3, importance: 8, emotionalValence: 0 },
      { id: "d", type: "observation", content: "D", gameDay: 1, gameTick: 1, importance: 9, emotionalValence: 0 },
      { id: "e", type: "observation", content: "E", gameDay: 1, gameTick: 9, importance: 8, emotionalValence: 0 },
    ];
    const result = composeDiary({ characterId: "npc_1", characterName: "老周", day: 1, memories, events: noEvt, nameOf });
    // importance 9 先；其余 8 按 tick(3) → tick(5, id a<b)；截断 3 条
    expect(result.sections[2].lines).toEqual(["我记得：D", "我记得：C", "我记得：A"]);
  });

  it("心情阈值：均值恰为 ±0.3 记平静，越界才变化", () => {
    const at = (v: number): DiaryMemoryInput[] => [
      { id: "m1", type: "observation", content: "x", gameDay: 1, gameTick: 0, importance: 1, emotionalValence: v },
    ];
    expect(composeDiary({ characterId: "n", characterName: "n", day: 1, memories: at(0.3), events: noEvt, nameOf }).mood).toBe("心情平静");
    expect(composeDiary({ characterId: "n", characterName: "n", day: 1, memories: at(0.31), events: noEvt, nameOf }).mood).toBe("心情不错");
    expect(composeDiary({ characterId: "n", characterName: "n", day: 1, memories: at(-0.3), events: noEvt, nameOf }).mood).toBe("心情平静");
    expect(composeDiary({ characterId: "n", characterName: "n", day: 1, memories: at(-0.31), events: noEvt, nameOf }).mood).toBe("心情低落");
    expect(composeDiary({ characterId: "n", characterName: "n", day: 1, memories: noMem, events: noEvt, nameOf }).mood).toBe("心情平静");
  });

  it("eventTouchesCharacter 覆盖 actor/target/对话发言人", () => {
    const base = { id: "e", type: "dialogue", gameDay: 1, gameTick: 0, data: {} } as DiaryEventInput;
    expect(eventTouchesCharacter({ ...base, actorId: "npc_1" }, "npc_1")).toBe(true);
    expect(eventTouchesCharacter({ ...base, targetId: "npc_1" }, "npc_1")).toBe(true);
    expect(
      eventTouchesCharacter({ ...base, data: { turns: [{ speaker: "npc_1", content: "x" }] } }, "npc_1"),
    ).toBe(true);
    expect(eventTouchesCharacter({ ...base, actorId: "npc_2" }, "npc_1")).toBe(false);
  });
});

// WX-UX-REQ-009 / WX-UX-TEST-009 —— 「着手 N 件 / 做完 M 件」按 actionName 当日配对，
// 修复 completed 可能大于 started 的语义矛盾（跨日孤立 action_end 不再计入完成数）。
describe("pairActions（WX-UX-REQ-009 配对计数）", () => {
  it("同名 start/end 一对 → started=1, completed=1, carriedOverFromYesterday=0", () => {
    const events: DiaryEventInput[] = [
      makeEvent({ id: "s1", type: "action_start", actorId: "npc_1", gameTick: 2, data: { actionName: "开酒馆门" } }),
      makeEvent({ id: "e1", type: "action_end", actorId: "npc_1", gameTick: 6, data: { actionName: "开酒馆门" } }),
    ];
    expect(pairActions(events, "npc_1")).toEqual({
      started: 1,
      completed: 1,
      carriedOverFromYesterday: 0,
      carriedOverActionName: null,
    });
  });

  it("孤立 action_end（当日无同名 start）不计入 completed，计入 carriedOverFromYesterday", () => {
    // 复现瑕疵场景：昨天开始的「关酒馆门」今天才 end（孤立），今天新开始的「扫地」还没做完。
    const events: DiaryEventInput[] = [
      makeEvent({ id: "carry-end", type: "action_end", actorId: "npc_1", gameTick: 1, data: { actionName: "关酒馆门" } }),
      makeEvent({ id: "s-sweep", type: "action_start", actorId: "npc_1", gameTick: 3, data: { actionName: "扫地" } }),
    ];
    const result = pairActions(events, "npc_1");
    expect(result).toEqual({
      started: 1,
      completed: 0,
      carriedOverFromYesterday: 1,
      carriedOverActionName: "关酒馆门",
    });
    // 语义不变量：做完的事不能比着手的还多。
    expect(result.completed).toBeLessThanOrEqual(result.started + result.carriedOverFromYesterday);
    expect(result.completed).toBeLessThanOrEqual(result.started);
  });

  it("同一 actionName 当日出现两组 start/end 交错 → 按 tick 就近配对，互不混淆", () => {
    const events: DiaryEventInput[] = [
      makeEvent({ id: "s1", type: "action_start", actorId: "npc_1", gameTick: 1, data: { actionName: "摆摊" } }),
      makeEvent({ id: "e1", type: "action_end", actorId: "npc_1", gameTick: 3, data: { actionName: "摆摊" } }),
      makeEvent({ id: "s2", type: "action_start", actorId: "npc_1", gameTick: 5, data: { actionName: "摆摊" } }),
      makeEvent({ id: "e2", type: "action_end", actorId: "npc_1", gameTick: 8, data: { actionName: "摆摊" } }),
    ];
    expect(pairActions(events, "npc_1")).toEqual({
      started: 2,
      completed: 2,
      carriedOverFromYesterday: 0,
      carriedOverActionName: null,
    });
  });

  it("其他角色的 start/end 不串味", () => {
    const events: DiaryEventInput[] = [
      makeEvent({ id: "s1", type: "action_start", actorId: "npc_2", gameTick: 1, data: { actionName: "摆摊" } }),
      makeEvent({ id: "e1", type: "action_end", actorId: "npc_2", gameTick: 3, data: { actionName: "摆摊" } }),
    ];
    expect(pairActions(events, "npc_1")).toEqual({
      started: 0,
      completed: 0,
      carriedOverFromYesterday: 0,
      carriedOverActionName: null,
    });
  });
});

describe("composeDiary 日记文案（WX-UX-REQ-009 回归：延续昨天的事）", () => {
  const noMem: DiaryMemoryInput[] = [];
  const nameOf = (id: string) => NAMES[id];

  it("孤立 action_end + 未完成 action_start → 文案「做完了 0 件」+ 追加延续行", () => {
    const events: DiaryEventInput[] = [
      makeEvent({ id: "carry-end", type: "action_end", actorId: "npc_1", gameTick: 1, data: { actionName: "关酒馆门" } }),
      makeEvent({ id: "s-sweep", type: "action_start", actorId: "npc_1", gameTick: 3, data: { actionName: "扫地" } }),
    ];
    const result = composeDiary({ characterId: "npc_1", characterName: "老周", day: 1, memories: noMem, events, nameOf });
    expect(result.counts).toEqual({
      actionsStarted: 1,
      actionsCompleted: 0,
      carriedOverFromYesterday: 1,
      conversations: 0,
      importantMemories: 0,
    });
    const schedule = result.sections[0].lines.join("\n");
    expect(schedule).toContain("着手了 1 件事，做完了 0 件");
    expect(schedule).toContain("昨天的「关酒馆门」今天才算结束。");
  });

  it("无延续事件时不追加延续行", () => {
    const events: DiaryEventInput[] = [
      makeEvent({ id: "s1", type: "action_start", actorId: "npc_1", gameTick: 2, data: { actionName: "开酒馆门" } }),
      makeEvent({ id: "e1", type: "action_end", actorId: "npc_1", gameTick: 6, data: { actionName: "开酒馆门" } }),
    ];
    const result = composeDiary({ characterId: "npc_1", characterName: "老周", day: 1, memories: noMem, events, nameOf });
    const schedule = result.sections[0].lines.join("\n");
    expect(schedule).not.toContain("今天才算结束");
  });
});
