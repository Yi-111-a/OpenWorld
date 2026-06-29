import { describe, it, expect, beforeEach } from "vitest";
import * as sessions from "../server/src/services/player-dialogue-sessions.js";
import type { DialogueSession } from "../server/src/types/index.js";

// WX-MOVE-REQ-007 / WX-MOVE-TEST-007 — 活动会话存活层（create/get/touch/delete/clearAll/TTL）。
// 纯内存层、确定性：所有 TTL 相关函数接受显式 now，不依赖真实挂钟。

function makeSession(id: string, participants: [string, string]): DialogueSession {
  const t = { day: 1, tick: 0 };
  return {
    id,
    participants,
    location: "sq",
    startedAt: t,
    lastUpdatedAt: t,
    status: "active",
    nextSpeaker: participants[1],
    transcript: [],
    turnsThisTick: 0,
    totalTurns: 0,
    initiatorId: participants[0],
    motivation: "玩家主动发起对话",
    tags: [],
  };
}

const TTL = sessions.PLAYER_DIALOGUE_SESSION_TTL_MS;

describe("玩家对话活动会话存活层（WX-MOVE-REQ-007）", () => {
  beforeEach(() => sessions.clearAllSessions());

  it("create/get 往返：登记后可取回同一会话", () => {
    const s = makeSession("c1", ["laozhang", "xiaoli"]);
    sessions.createSession(s, 1000);
    const got = sessions.getSession("c1", 1000);
    expect(got).toBe(s);
    expect(sessions.activeSessionCount()).toBe(1);
  });

  it("get 不存在的会话返回 undefined", () => {
    expect(sessions.getSession("nope", 0)).toBeUndefined();
  });

  it("TTL：超过未活动时长后 get 惰性清除并返回 undefined", () => {
    sessions.createSession(makeSession("c1", ["a", "b"]), 0);
    // TTL 边界内仍在。
    expect(sessions.getSession("c1", TTL - 1)).toBeDefined();
    // 到/过 TTL → 过期清除。
    expect(sessions.getSession("c1", TTL)).toBeUndefined();
    expect(sessions.activeSessionCount()).toBe(0);
  });

  it("touch 刷新活动时间，延后过期", () => {
    sessions.createSession(makeSession("c1", ["a", "b"]), 0);
    // 在过期前 touch，把活动时间推进到 T。
    const T = TTL - 100;
    sessions.touchSession("c1", T);
    // 原本应在 TTL 过期；touch 后窗口顺延，T+TTL-1 仍在。
    expect(sessions.getSession("c1", T + TTL - 1)).toBeDefined();
    expect(sessions.getSession("c1", T + TTL)).toBeUndefined();
  });

  it("touch 不存在的会话是无操作（不抛）", () => {
    expect(() => sessions.touchSession("nope", 0)).not.toThrow();
  });

  it("delete 删除会话；对已删会话再次 delete 幂等不抛", () => {
    sessions.createSession(makeSession("c1", ["a", "b"]), 0);
    sessions.deleteSession("c1");
    expect(sessions.getSession("c1", 0)).toBeUndefined();
    expect(() => sessions.deleteSession("c1")).not.toThrow();
    expect(sessions.activeSessionCount()).toBe(0);
  });

  it("clearAll 清空所有活动会话（换世界/测试隔离）", () => {
    sessions.createSession(makeSession("c1", ["a", "b"]), 0);
    sessions.createSession(makeSession("c2", ["a", "c"]), 0);
    expect(sessions.activeSessionCount()).toBe(2);
    sessions.clearAllSessions();
    expect(sessions.activeSessionCount()).toBe(0);
    expect(sessions.getSession("c1", 0)).toBeUndefined();
  });

  it("sweepExpiredSessions 只清过期、保留活跃", () => {
    sessions.createSession(makeSession("old", ["a", "b"]), 0);
    sessions.createSession(makeSession("fresh", ["a", "c"]), TTL); // 新近活动
    sessions.sweepExpiredSessions(TTL + 1);
    expect(sessions.getSession("old", TTL + 1)).toBeUndefined();
    expect(sessions.getSession("fresh", TTL + 1)).toBeDefined();
  });
});
