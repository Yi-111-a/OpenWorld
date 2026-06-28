import { describe, it, expect } from "vitest";
import type { SimulationEvent } from "../../../types/api";
import { classifyDialogueEvent, adaptDialogueEvent } from "../dialogue-adapter";

function dlgEvent(opts: {
  conversationId?: string;
  phase?: "turn" | "complete";
  turns?: { speaker: string; content: string }[];
  participants?: string[];
  tags?: string[];
  actorId?: string;
  targetId?: string;
  gameTick?: number;
}): SimulationEvent {
  const turns = opts.turns ?? [{ speaker: "a", content: "Hello" }];
  return {
    id: "ev1",
    type: "dialogue",
    gameDay: 1,
    gameTick: opts.gameTick ?? 3,
    actorId: opts.actorId ?? "a",
    targetId: opts.targetId ?? "b",
    createdAt: "2026-01-01T00:00:00Z",
    data: {
      conversationId: opts.conversationId ?? "c1",
      phase: opts.phase ?? "turn",
      turns,
      turnIndexStart: 0,
      isFinal: opts.phase === "complete",
      participants: opts.participants ?? ["a", "b"],
    },
    ...(opts.tags ? { tags: opts.tags } : {}),
  } as unknown as SimulationEvent;
}

const resolveName = (id: string | null) =>
  id === "a" ? { name: "Alice", role: "knight" } : id === "b" ? { name: "Bob", role: "vendor" } : { name: id ?? "?" };

describe("classifyDialogueEvent", () => {
  it("classifies player_initiated-tagged events as player_active", () => {
    expect(classifyDialogueEvent(dlgEvent({ tags: ["x", "player_initiated"] }), null)).toBe("player_active");
  });

  it("classifies an event matching the pending F-interaction as player_active", () => {
    const pending = { token: "t1", initiatorId: "a", targetId: "b", at: 0 };
    expect(classifyDialogueEvent(dlgEvent({ participants: ["b", "a"] }), pending)).toBe("player_active");
  });

  it("classifies unrelated dialogue as npc_ambient", () => {
    expect(classifyDialogueEvent(dlgEvent({ participants: ["c", "d"] }), null)).toBe("npc_ambient");
    const pending = { token: "t1", initiatorId: "a", targetId: "b", at: 0 };
    expect(classifyDialogueEvent(dlgEvent({ participants: ["c", "d"] }), pending)).toBe("npc_ambient");
  });
});

describe("adaptDialogueEvent", () => {
  it("normalizes participants, turns and ids", () => {
    const n = adaptDialogueEvent(dlgEvent({ turns: [{ speaker: "a", content: "Hi" }, { speaker: "b", content: "Yo" }] }), {
      source: "dialogue_event",
      kind: "player_active",
      resolveName,
    });
    expect(n).not.toBeNull();
    expect(n!.participants.map((p) => p.name)).toEqual(["Alice", "Bob"]);
    expect(n!.turns[0]).toMatchObject({ id: "c1:0", speakerId: "a", speakerName: "Alice", text: "Hi" });
    expect(n!.turns[1].id).toBe("c1:1");
    expect(n!.initiatorId).toBe("a");
    expect(n!.targetId).toBe("b");
    expect(n!.isFinal).toBe(false);
  });

  it("marks complete-phase events final", () => {
    const n = adaptDialogueEvent(dlgEvent({ phase: "complete" }), {
      source: "dialogue_event",
      kind: "player_active",
      resolveName,
    });
    expect(n!.isFinal).toBe(true);
  });

  it("returns null for a malformed event", () => {
    const bad = { id: "x", type: "dialogue", gameDay: 1, gameTick: 1, createdAt: "", data: {} } as unknown as SimulationEvent;
    expect(adaptDialogueEvent(bad, { source: "dialogue_event", kind: "npc_ambient", resolveName })).toBeNull();
  });

  it("carries a portrait when a resolver is given", () => {
    const n = adaptDialogueEvent(dlgEvent({}), {
      source: "dialogue_event",
      kind: "player_active",
      resolveName,
      resolvePortrait: (id) => (id ? `/p/${id}.png` : null),
    });
    expect(n!.participants[0].portraitUrl).toBe("/p/a.png");
    expect(n!.turns[0].portraitUrl).toBe("/p/a.png");
  });
});
