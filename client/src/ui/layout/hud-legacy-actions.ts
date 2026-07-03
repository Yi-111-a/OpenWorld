// Transitional migration bridge: the new HUD opens EXISTING legacy windows via
// these explicit callbacks, supplied by AppContent. This is NOT a new global
// contract — it exists only so the redesigned HUD can launch un-migrated
// windows (WorldMap, QuestPanel, Timeline, GodPanel, ...) without reaching into
// AppContent internals or window globals. It will shrink as windows are
// migrated in later phases.

export interface HudLegacyActions {
  openWorldMap(): void;
  /** Navigate to the world library / create screen (to switch worlds). The
   * redesigned HUD has no other path back to it. */
  openWorldLibrary(): void;
  openQuestPanel(): void;
  openTimeline(): void;
  openGodMode(): void;
  openSandboxChat(): void;
  openDebugTools(): void;
  /** Open the legacy character detail window (e.g. portrait click). */
  openCharacterDetail(characterId: string): void;
  /** Phase 4 transitional bridge: open the legacy ShopPanel for an NPC, used by
   * a dialogue "open_shop" option. A full ShopWindow lands in Phase 5. */
  openShop(npcId: string): void;
  /** WX-REL-REQ-006 — open the relationship graph panel (optional: older
   * mocks/callers without the living-town step-2 windows simply omit it). */
  openRelationshipGraph?(): void;
}
