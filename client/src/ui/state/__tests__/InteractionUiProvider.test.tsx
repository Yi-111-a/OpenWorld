import { describe, it, expect } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type { ReactNode } from "react";
import {
  InteractionUiProvider,
  useInteractionUiState,
  useInteractionUiActions,
} from "../InteractionUiProvider";

const wrapper = ({ children }: { children: ReactNode }) => (
  <InteractionUiProvider>{children}</InteractionUiProvider>
);

function setup() {
  return renderHook(
    () => ({ state: useInteractionUiState(), actions: useInteractionUiActions() }),
    { wrapper },
  );
}

describe("InteractionUiProvider", () => {
  it("starts exploring with no selection", () => {
    const { result } = setup();
    expect(result.current.state.mode).toBe("exploring");
    expect(result.current.state.selectedCharacterId).toBeNull();
  });

  it("selectCharacter → character_selected with id + timestamp", () => {
    const { result } = setup();
    act(() => result.current.actions.selectCharacter("npc1"));
    expect(result.current.state.mode).toBe("character_selected");
    expect(result.current.state.selectedCharacterId).toBe("npc1");
    expect(typeof result.current.state.selectedAt).toBe("number");
  });

  it("clearCharacterSelection → exploring", () => {
    const { result } = setup();
    act(() => result.current.actions.selectCharacter("npc1"));
    act(() => result.current.actions.clearCharacterSelection());
    expect(result.current.state.mode).toBe("exploring");
    expect(result.current.state.selectedCharacterId).toBeNull();
  });

  it("openCharacterProfile requires a selection; close returns to selected", () => {
    const { result } = setup();
    act(() => result.current.actions.openCharacterProfile());
    expect(result.current.state.mode).toBe("exploring"); // ignored without selection

    act(() => result.current.actions.selectCharacter("npc1"));
    act(() => result.current.actions.openCharacterProfile());
    expect(result.current.state.mode).toBe("character_profile");
    expect(result.current.state.selectedCharacterId).toBe("npc1");

    act(() => result.current.actions.closeCharacterProfile());
    expect(result.current.state.mode).toBe("character_selected");
    expect(result.current.state.selectedCharacterId).toBe("npc1");
  });

  it("enter/exit legacy dialogue keeps the selection", () => {
    const { result } = setup();
    act(() => result.current.actions.selectCharacter("npc1"));
    act(() => result.current.actions.enterLegacyDialogue());
    expect(result.current.state.mode).toBe("legacy_dialogue");
    act(() => result.current.actions.exitLegacyDialogue());
    expect(result.current.state.mode).toBe("character_selected");
    expect(result.current.state.selectedCharacterId).toBe("npc1");
  });
});
