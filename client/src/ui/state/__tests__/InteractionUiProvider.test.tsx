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

  it("dialogue→shop: openShop sets shop mode + vendor; a late exitLegacyDialogue must NOT clobber it", () => {
    const { result } = setup();
    act(() => result.current.actions.selectCharacter("npc1"));
    act(() => result.current.actions.enterLegacyDialogue());
    // open_shop fires while the dialogue is still finalising.
    act(() => result.current.actions.openShop("npc1"));
    expect(result.current.state.mode).toBe("shop");
    expect(result.current.state.activeVendorId).toBe("npc1");
    // The dialogue session's delayed finalize calls exitLegacyDialogue — guarded.
    act(() => result.current.actions.exitLegacyDialogue());
    expect(result.current.state.mode).toBe("shop");
    expect(result.current.state.activeVendorId).toBe("npc1");
  });

  it("closeShop returns to character_selected and clears the vendor", () => {
    const { result } = setup();
    act(() => result.current.actions.selectCharacter("npc1"));
    act(() => result.current.actions.openShop("npc1"));
    act(() => result.current.actions.closeShop());
    expect(result.current.state.mode).toBe("character_selected");
    expect(result.current.state.activeVendorId).toBeNull();
  });

  it("closeShop returns to exploring when nothing is selected", () => {
    const { result } = setup();
    act(() => result.current.actions.openShop("npc1"));
    expect(result.current.state.mode).toBe("shop");
    act(() => result.current.actions.closeShop());
    expect(result.current.state.mode).toBe("exploring");
  });

  it("open/close quest journal returns to the previous mode", () => {
    const { result } = setup();
    act(() => result.current.actions.openQuestJournal());
    expect(result.current.state.mode).toBe("quest_journal");
    act(() => result.current.actions.closeQuestJournal());
    expect(result.current.state.mode).toBe("exploring");

    act(() => result.current.actions.selectCharacter("npc1"));
    act(() => result.current.actions.openQuestJournal());
    act(() => result.current.actions.closeQuestJournal());
    expect(result.current.state.mode).toBe("character_selected");
  });

  it("selecting a different character clears an open shop", () => {
    const { result } = setup();
    act(() => result.current.actions.openShop("npc1"));
    act(() => result.current.actions.selectCharacter("npc2"));
    expect(result.current.state.mode).toBe("character_selected");
    expect(result.current.state.activeVendorId).toBeNull();
  });
});
