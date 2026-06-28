import { describe, it, expect } from "vitest";
import {
  gameErrorMessageKey,
  normalizeGameErrorCode,
} from "../game-error-map";

describe("game-error-map", () => {
  it("maps known codes to their i18n keys", () => {
    expect(gameErrorMessageKey("not_controlled")).toBe("ui.interaction.noControlledCharacter");
    expect(gameErrorMessageKey("too_far")).toBe("ui.interaction.tooFar");
    expect(gameErrorMessageKey("same_character")).toBe("ui.interaction.sameCharacter");
    expect(gameErrorMessageKey("different_map")).toBe("ui.interaction.differentMap");
    expect(gameErrorMessageKey("dialogue_busy")).toBe("ui.interaction.dialogueBusy");
    expect(gameErrorMessageKey("network_error")).toBe("ui.interaction.dialogueFailed");
    expect(gameErrorMessageKey("no_target")).toBe("ui.interaction.noTarget");
  });

  it("falls back to a generic message for unknown/empty codes", () => {
    expect(gameErrorMessageKey("totally_made_up")).toBe("ui.interaction.dialogueFailed");
    expect(gameErrorMessageKey(null)).toBe("ui.interaction.dialogueFailed");
    expect(gameErrorMessageKey(undefined)).toBe("ui.interaction.dialogueFailed");
  });

  it("normalizes codes", () => {
    expect(normalizeGameErrorCode("too_far")).toBe("too_far");
    expect(normalizeGameErrorCode("nope")).toBe("unknown");
  });
});
