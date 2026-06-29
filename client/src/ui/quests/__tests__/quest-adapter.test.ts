import { describe, it, expect } from "vitest";
import { toQuestViewModel } from "../quest-adapter";
import type { InventoryInfo, QuestInfo } from "../../../types/api";

const t = (k: string) => k;

function quest(overrides: Partial<QuestInfo> = {}): QuestInfo {
  return {
    id: "q1",
    giverId: "npc1",
    type: "fetch",
    itemName: "茶饼",
    title: "送一份茶饼",
    description: "去找李掌柜要一份茶饼。",
    rewardGold: 5,
    status: "offered",
    ...overrides,
  };
}

function inv(items: Array<{ name: string; qty: number }> = [], gold = 0): InventoryInfo {
  return {
    characterId: "p1",
    gold,
    slots: 12,
    items: items.map((it, i) => ({ id: `i${i}`, ownerId: "p1", kind: "consumable", ...it })),
  };
}

describe("toQuestViewModel", () => {
  it("preserves real fields verbatim and never invents counts", () => {
    const vm = toQuestViewModel(quest(), { t, inventory: null });
    expect(vm.id).toBe("q1");
    expect(vm.giverId).toBe("npc1");
    expect(vm.title).toBe("送一份茶饼");
    expect(vm.description).toBe("去找李掌柜要一份茶饼。");
    expect(vm.itemName).toBe("茶饼");
    expect(vm.rewardGold).toBe(5);
    expect(vm.progressText).toBeNull();
  });

  it("hides reward when server returned 0 (no fake gold slot)", () => {
    const vm = toQuestViewModel(quest({ rewardGold: 0 }), { t, inventory: null });
    expect(vm.rewardGold).toBeNull();
  });

  it("treats blank itemName / targetId as null (never empty string)", () => {
    const vm = toQuestViewModel(
      quest({ itemName: "  ", targetId: "" }),
      { t, inventory: null },
    );
    expect(vm.itemName).toBeNull();
    expect(vm.targetId).toBeNull();
  });

  describe("presentationState", () => {
    it("offered → offered", () => {
      const vm = toQuestViewModel(quest({ status: "offered" }), { t, inventory: null });
      expect(vm.presentationState).toBe("offered");
    });

    it("completed → completed (and never re-offers action)", () => {
      const vm = toQuestViewModel(quest({ status: "completed" }), { t, inventory: null });
      expect(vm.presentationState).toBe("completed");
    });

    it("failed → completed (terminal, read-only)", () => {
      const vm = toQuestViewModel(quest({ status: "failed" }), { t, inventory: null });
      expect(vm.presentationState).toBe("completed");
    });

    it("accepted + no inventory data → in_progress (unknown hint)", () => {
      const vm = toQuestViewModel(quest({ status: "accepted" }), { t, inventory: null });
      expect(vm.presentationState).toBe("in_progress");
      expect(vm.completionHint.state).toBe("unknown");
    });

    it("fetch accepted + has item in inventory → ready_to_complete", () => {
      const vm = toQuestViewModel(
        quest({ status: "accepted", type: "fetch", itemName: "茶饼" }),
        { t, inventory: inv([{ name: "茶饼", qty: 1 }]) },
      );
      expect(vm.presentationState).toBe("ready_to_complete");
      expect(vm.completionHint.state).toBe("possibly_ready");
    });

    it("fetch accepted but inventory lacks item → in_progress (not_ready)", () => {
      const vm = toQuestViewModel(
        quest({ status: "accepted", type: "fetch", itemName: "茶饼" }),
        { t, inventory: inv([{ name: "茶碗", qty: 1 }]) },
      );
      expect(vm.presentationState).toBe("in_progress");
      expect(vm.completionHint.state).toBe("not_ready");
    });

    it("deliver accepted + has item → ready_to_complete (but proximity is server-only)", () => {
      const vm = toQuestViewModel(
        quest({ status: "accepted", type: "deliver", itemName: "信件" }),
        { t, inventory: inv([{ name: "信件", qty: 1 }]) },
      );
      expect(vm.presentationState).toBe("ready_to_complete");
    });

    it("talk accepted → in_progress (cannot reason about conversation)", () => {
      const vm = toQuestViewModel(
        quest({ status: "accepted", type: "talk", itemName: undefined }),
        { t, inventory: inv() },
      );
      expect(vm.presentationState).toBe("in_progress");
      expect(vm.completionHint.state).toBe("unknown");
    });
  });

  describe("objectiveText", () => {
    it("fetch shows the literal item name", () => {
      const vm = toQuestViewModel(
        quest({ type: "fetch", itemName: "茶饼" }),
        { t, inventory: null },
      );
      expect(vm.objectiveText).toContain("茶饼");
    });

    it("deliver shows resolved target name when available", () => {
      const vm = toQuestViewModel(
        quest({ type: "deliver", itemName: "信件", targetId: "npc99" }),
        {
          t,
          inventory: null,
          resolveCharName: (id) => (id === "npc99" ? "李掌柜" : null),
        },
      );
      expect(vm.objectiveText).toContain("信件");
      expect(vm.objectiveText).toContain("李掌柜");
    });

    it("talk falls back to target id when resolver returns null", () => {
      const vm = toQuestViewModel(
        quest({ type: "talk", itemName: undefined, targetId: "npc77" }),
        { t, inventory: null, resolveCharName: () => null },
      );
      expect(vm.objectiveText).toContain("npc77");
    });
  });
});
