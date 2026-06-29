import { describe, expect, it } from "vitest";
import { questErrorI18nKey, questErrorIsTerminal } from "../quest-errors";

describe("questErrorI18nKey", () => {
  it("maps the real accept codes", () => {
    expect(questErrorI18nKey("not_found")).toBe("ui.quest.errors.notFound");
    expect(questErrorI18nKey("not_offered")).toBe("ui.quest.errors.notAccepted");
    expect(questErrorI18nKey("cross_map")).toBe("ui.quest.errors.differentMap");
    expect(questErrorI18nKey("self_giver")).toBe("ui.quest.errors.wrongCharacter");
    expect(questErrorI18nKey("already_completed")).toBe("ui.quest.errors.alreadyCompleted");
    expect(questErrorI18nKey("low_reputation")).toBe("ui.quest.errors.lowReputation");
    expect(questErrorI18nKey("not_controlled")).toBe("ui.quest.errors.notControlled");
  });

  it("maps the real complete codes", () => {
    expect(questErrorI18nKey("not_accepted")).toBe("ui.quest.errors.notAccepted");
    expect(questErrorI18nKey("condition_unmet")).toBe("ui.quest.errors.missingItems");
  });

  it("aliases network_error and unknown to friendly defaults", () => {
    expect(questErrorI18nKey("network_error")).toBe("ui.quest.errors.network");
    expect(questErrorI18nKey()).toBe("ui.quest.errors.generic");
    expect(questErrorI18nKey("unknown_code_from_future")).toBe("ui.quest.errors.generic");
  });
});

describe("questErrorIsTerminal", () => {
  it("flags codes that mean the quest is no longer actionable", () => {
    expect(questErrorIsTerminal("not_found")).toBe(true);
    expect(questErrorIsTerminal("already_completed")).toBe(true);
    expect(questErrorIsTerminal("self_giver")).toBe(true);
    expect(questErrorIsTerminal("cross_map")).toBe(true);
  });

  it("leaves recoverable failures alone (still actionable)", () => {
    expect(questErrorIsTerminal("condition_unmet")).toBe(false);
    expect(questErrorIsTerminal("low_reputation")).toBe(false);
    expect(questErrorIsTerminal("not_controlled")).toBe(false);
    expect(questErrorIsTerminal(undefined)).toBe(false);
  });
});
