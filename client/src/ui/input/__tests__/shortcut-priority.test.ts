import { describe, it, expect } from "vitest";
import {
  resolveEffectiveMode,
  resolveShortcut,
  type InteractionMode,
} from "../shortcut-priority";

const NO_HUD = { systemMenuOpen: false, eventFeedOpen: false, legacyModalOpen: false };

describe("resolveEffectiveMode", () => {
  it("ranks system menu above everything", () => {
    expect(resolveEffectiveMode("character_profile", { ...NO_HUD, systemMenuOpen: true })).toBe("system_menu");
  });
  it("ranks legacy modal above event feed", () => {
    expect(resolveEffectiveMode("exploring", { ...NO_HUD, legacyModalOpen: true, eventFeedOpen: true })).toBe("legacy_modal");
  });
  it("ranks event feed above interaction modes", () => {
    expect(resolveEffectiveMode("character_selected", { ...NO_HUD, eventFeedOpen: true })).toBe("event_feed");
  });
  it("passes through interaction-owned modes when no HUD window is open", () => {
    expect(resolveEffectiveMode("character_profile", NO_HUD)).toBe("character_profile");
    expect(resolveEffectiveMode("legacy_dialogue", NO_HUD)).toBe("legacy_dialogue");
    expect(resolveEffectiveMode("character_selected", NO_HUD)).toBe("character_selected");
    expect(resolveEffectiveMode("exploring", NO_HUD)).toBe("exploring");
  });
  it("shop / quest journal are blocking overlays above the event feed", () => {
    expect(resolveEffectiveMode("shop", NO_HUD)).toBe("shop");
    expect(resolveEffectiveMode("quest_journal", NO_HUD)).toBe("quest_journal");
    expect(resolveEffectiveMode("shop", { ...NO_HUD, eventFeedOpen: true })).toBe("shop");
    // ...but still below the system menu / legacy modal.
    expect(resolveEffectiveMode("shop", { ...NO_HUD, systemMenuOpen: true })).toBe("system_menu");
  });
});

function key(k: string, mode: InteractionMode, opts: { editableFocused?: boolean; overlayActive?: boolean } = {}) {
  return resolveShortcut({
    key: k,
    effectiveMode: mode,
    editableFocused: opts.editableFocused ?? false,
    overlayActive: opts.overlayActive ?? false,
  });
}

describe("resolveShortcut", () => {
  it("ignores every shortcut while a text field is focused", () => {
    for (const k of ["escape", "q", "e", "f"]) {
      const d = key(k, "character_selected", { editableFocused: true });
      expect(d.action).toBe("none");
      expect(d.blockPhaser).toBe(false);
    }
  });

  it("Escape defers to an open overlay and does NOT block Phaser", () => {
    const d = key("escape", "system_menu");
    expect(d.action).toBe("deferToOverlay");
    expect(d.blockPhaser).toBe(false);
  });

  it("Escape clears the selection and blocks Phaser release", () => {
    const d = key("escape", "character_selected");
    expect(d.action).toBe("clearSelection");
    expect(d.blockPhaser).toBe(true);
  });

  it("Escape while exploring blocks Phaser but does nothing (no release)", () => {
    const d = key("escape", "exploring");
    expect(d.action).toBe("none");
    expect(d.blockPhaser).toBe(true);
  });

  it("Escape exits a player dialogue", () => {
    const d = key("escape", "legacy_dialogue");
    expect(d.action).toBe("exitDialogue");
    expect(d.blockPhaser).toBe(true);
  });

  it("Q / E open quests / events while exploring", () => {
    expect(key("q", "exploring").action).toBe("openQuests");
    expect(key("e", "exploring").action).toBe("openEvents");
  });

  it("Q / E are swallowed while an overlay is open", () => {
    expect(key("q", "character_selected", { overlayActive: true }).action).toBe("none");
    expect(key("e", "character_selected", { overlayActive: true }).action).toBe("none");
  });

  it("F attempts an interaction when selected or exploring", () => {
    expect(key("f", "character_selected").action).toBe("interact");
    expect(key("f", "exploring").action).toBe("interact");
  });

  it("F does nothing during a dialogue (no re-send)", () => {
    expect(key("f", "legacy_dialogue").action).toBe("none");
  });

  it("non-shortcut keys are ignored", () => {
    expect(key("z", "exploring").action).toBe("none");
  });

  it("Q / E are swallowed while the shop or quest journal is open (overlay mode)", () => {
    // Shop / quest_journal are in OVERLAY_MODES, so the pure resolver defers
    // shortcuts to them (the arbiter closes them directly before this runs).
    expect(key("q", "shop").action).toBe("none");
    expect(key("e", "quest_journal").action).toBe("none");
    expect(key("f", "shop").action).toBe("none");
    expect(key("escape", "shop").action).toBe("deferToOverlay");
    expect(key("escape", "quest_journal").action).toBe("deferToOverlay");
  });
});
