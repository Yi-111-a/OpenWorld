import { describe, expect, it } from "vitest";
import { buildQuestDialogueOptions } from "../quest-dialogue-options";
import type { QuestViewModel } from "../quest-types";

const t = (k: string) => k;

function vm(overrides: Partial<QuestViewModel> = {}): QuestViewModel {
  return {
    id: "q1",
    giverId: "npc1",
    type: "fetch",
    title: "送一份茶饼",
    description: "去找李掌柜要一份茶饼。",
    itemName: "茶饼",
    targetId: null,
    rewardGold: 5,
    serverStatus: "offered",
    presentationState: "offered",
    objectiveText: "fetch · 茶饼",
    progressText: null,
    completionHint: { state: "unknown" },
    ...overrides,
  };
}

describe("buildQuestDialogueOptions", () => {
  it("returns no options when this NPC has no relevant quests", () => {
    const opts = buildQuestDialogueOptions("npc1", { offered: [], accepted: [], canActOnQuests: true }, t);
    expect(opts).toEqual([]);
  });

  it("single offered → accept option uses the bare label (no title suffix)", () => {
    const opts = buildQuestDialogueOptions(
      "npc1",
      { offered: [vm()], accepted: [], canActOnQuests: true },
      t,
    );
    expect(opts.map((o) => o.id)).toEqual(["accept_quest_q1", "leave"]);
    expect(opts[0].label).toBe("ui.dialogue.acceptQuest");
    expect(opts[0].action).toEqual({ type: "accept_quest", questId: "q1" });
    expect(opts[0].enabled).toBe(true);
  });

  it("multiple offered → one option per quest, label includes title (no silent first-match)", () => {
    const opts = buildQuestDialogueOptions(
      "npc1",
      {
        offered: [vm({ id: "q1", title: "A" }), vm({ id: "q2", title: "B" })],
        accepted: [],
        canActOnQuests: true,
      },
      t,
    );
    expect(opts.map((o) => o.id)).toEqual([
      "accept_quest_q1",
      "accept_quest_q2",
      "leave",
    ]);
    expect(opts[0].label).toContain("A");
    expect(opts[1].label).toContain("B");
  });

  it("accepted + ready_to_complete → complete option (not just report-back)", () => {
    const opts = buildQuestDialogueOptions(
      "npc1",
      {
        offered: [],
        accepted: [vm({ serverStatus: "accepted", presentationState: "ready_to_complete" })],
        canActOnQuests: true,
      },
      t,
    );
    expect(opts.map((o) => o.id)).toEqual(["complete_quest_q1", "leave"]);
    expect(opts[0].label).toBe("ui.dialogue.completeQuest");
    expect(opts[0].action).toEqual({ type: "complete_quest", questId: "q1" });
  });

  it("accepted + unknown → report-back option (server adjudicates)", () => {
    const opts = buildQuestDialogueOptions(
      "npc1",
      {
        offered: [],
        accepted: [vm({ serverStatus: "accepted", presentationState: "in_progress" })],
        canActOnQuests: true,
      },
      t,
    );
    expect(opts[0].label).toBe("ui.dialogue.reportBack");
    expect(opts[0].action).toEqual({ type: "complete_quest", questId: "q1" });
  });

  it("respects canActOnQuests by disabling but still showing options", () => {
    const opts = buildQuestDialogueOptions(
      "npc1",
      { offered: [vm()], accepted: [], canActOnQuests: false },
      t,
    );
    expect(opts[0].enabled).toBe(false);
    // leave is always enabled
    expect(opts[opts.length - 1].enabled).toBe(true);
  });

  it("mixed offered + accepted → emits both flavours in order, leave last", () => {
    const opts = buildQuestDialogueOptions(
      "npc1",
      {
        offered: [vm({ id: "q1" })],
        accepted: [vm({ id: "q2", serverStatus: "accepted", presentationState: "in_progress" })],
        canActOnQuests: true,
      },
      t,
    );
    expect(opts.map((o) => o.id)).toEqual([
      "accept_quest_q1",
      "complete_quest_q2",
      "leave",
    ]);
  });
});
