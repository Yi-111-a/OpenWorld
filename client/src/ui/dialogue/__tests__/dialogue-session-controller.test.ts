import { describe, it, expect } from "vitest";
import {
  dialogueReducer,
  initialDialogueState,
  currentTurn,
  isAtLastTurn,
  currentSpeaker,
  type DialogueReducerState,
} from "../dialogue-session-controller";
import type { NormalizedDialogue, DialogueOption } from "../dialogue-types";

function norm(opts: Partial<NormalizedDialogue> = {}): NormalizedDialogue {
  return {
    conversationId: "c1",
    kind: "player_active",
    source: "dialogue_event",
    initiatorId: "a",
    targetId: "b",
    participants: [
      { characterId: "a", name: "Alice" },
      { characterId: "b", name: "Bob" },
    ],
    turns: [
      { id: "c1:0", speakerId: "a", speakerName: "Alice", text: "Hi" },
      { id: "c1:1", speakerId: "b", speakerName: "Bob", text: "Yo" },
    ],
    turnIndexStart: 0,
    isFinal: false,
    fingerprint: "cid:c1",
    ...opts,
  };
}

function open(extra: Partial<NormalizedDialogue> = {}): DialogueReducerState {
  return dialogueReducer(initialDialogueState, { type: "open", normalized: norm(extra), startedAt: 1000 });
}

describe("dialogueReducer", () => {
  it("open creates an active session at turn 0", () => {
    const s = open().session!;
    expect(s.status).toBe("active");
    expect(s.currentTurnIndex).toBe(0);
    expect(s.allTurnsReceived).toBe(false);
    expect(s.id).toBe("c1");
  });

  it("open with no turns yields opening", () => {
    const s = open({ turns: [] }).session!;
    expect(s.status).toBe("opening");
  });

  it("open with isFinal marks all turns received", () => {
    expect(open({ isFinal: true }).session!.allTurnsReceived).toBe(true);
  });

  it("extend merges turns and flips opening→active + final", () => {
    let st = open({ turns: [], isFinal: false });
    st = dialogueReducer(st, {
      type: "extend",
      normalized: norm({ isFinal: true }),
    });
    expect(st.session!.status).toBe("active");
    expect(st.session!.turns).toHaveLength(2);
    expect(st.session!.allTurnsReceived).toBe(true);
  });

  it("advance walks turns then completes when all received and no options", () => {
    let st = open({ isFinal: true });
    expect(st.session!.currentTurnIndex).toBe(0);
    st = dialogueReducer(st, { type: "advance" });
    expect(st.session!.currentTurnIndex).toBe(1);
    st = dialogueReducer(st, { type: "advance" }); // at last + all received
    expect(st.session!.status).toBe("completing");
  });

  it("advance at the last turn waits if more turns may arrive", () => {
    let st = open({ turns: [{ id: "c1:0", speakerId: "a", speakerName: "Alice", text: "Hi" }], isFinal: false });
    st = dialogueReducer(st, { type: "advance" });
    expect(st.session!.status).toBe("active"); // unchanged, not completing
  });

  it("markAllReceived lets a waiting session complete", () => {
    let st = open({ turns: [{ id: "c1:0", speakerId: "a", speakerName: "Alice", text: "Hi" }], isFinal: false });
    st = dialogueReducer(st, { type: "advance" }); // stays active
    st = dialogueReducer(st, { type: "markAllReceived" });
    st = dialogueReducer(st, { type: "advance" });
    expect(st.session!.status).toBe("completing");
  });

  it("setOptions at the last turn moves to awaiting_choice", () => {
    const options: DialogueOption[] = [{ id: "o1", label: "Buy", enabled: true, action: { type: "close" } }];
    let st = open({ turns: [{ id: "c1:0", speakerId: "a", speakerName: "Alice", text: "Hi" }], isFinal: true });
    st = dialogueReducer(st, { type: "setOptions", options });
    expect(st.session!.status).toBe("awaiting_choice");
    expect(st.session!.options).toHaveLength(1);
  });

  it("complete/close/fail/reset transition correctly", () => {
    expect(dialogueReducer(open(), { type: "complete" }).session!.status).toBe("completing");
    expect(dialogueReducer(open(), { type: "close" }).session!.status).toBe("closed");
    expect(dialogueReducer(open(), { type: "fail" }).session!.status).toBe("error");
    expect(dialogueReducer(open(), { type: "reset" }).session).toBeNull();
  });

  it("open replaces any existing session (only one at a time)", () => {
    const st = dialogueReducer(open(), { type: "open", normalized: norm({ conversationId: "c2" }), startedAt: 2000 });
    expect(st.session!.id).toBe("c2");
  });

  it("extend ignores a different conversation", () => {
    const st = dialogueReducer(open(), { type: "extend", normalized: norm({ conversationId: "other" }) });
    expect(st.session!.id).toBe("c1");
    expect(st.session!.turns).toHaveLength(2);
  });
});

describe("read helpers", () => {
  it("currentTurn / isAtLastTurn / currentSpeaker", () => {
    let st = open({ isFinal: true });
    expect(currentTurn(st.session)!.text).toBe("Hi");
    expect(isAtLastTurn(st.session)).toBe(false);
    expect(currentSpeaker(st.session)!.name).toBe("Alice");
    st = dialogueReducer(st, { type: "advance" });
    expect(isAtLastTurn(st.session)).toBe(true);
    expect(currentSpeaker(st.session)!.name).toBe("Bob");
  });

  it("null-safe", () => {
    expect(currentTurn(null)).toBeNull();
    expect(isAtLastTurn(null)).toBe(false);
    expect(currentSpeaker(null)).toBeNull();
  });
});
