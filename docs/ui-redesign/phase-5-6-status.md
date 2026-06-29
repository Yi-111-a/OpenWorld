# Phase 5–6 Status — Shop & Quest Closed Loop

Status: **implemented & verified offline.** Client: typecheck + test-typecheck clean,
**321 client tests pass**, build succeeds. Root: 339 tests pass. Backend contract unchanged.

Contract source of truth: [`phase-5-6-audit.md`](./phase-5-6-audit.md) (real-code, no guessed fields).

## Shop entry flow (Phase 5)
F-interaction → player dialogue opens → `DialogueEnrichment` lazily reads `useVendor(npc, buyer)`
(404 ⇒ ordinary dialogue, no option; other errors ⇒ no surfaced failure). A confirmed vendor injects a
real **"看看商品 / view goods"** option once per session (merged with quest options when the NPC also
gives quests). Choosing it runs the `open_shop` action → enters the `shop` interaction mode
(flag `redesignedShopWindow`; legacy `ShopPanel` is the fallback). The `DialogueBox` hides while
`mode === shop|quest_journal`, so dialogue and shop are never on screen together.

## DialogueAction wiring
`buildDialogueActionExecutor` (DialogueActionAdapter): `open_shop` → `interaction.openShop(npcId)`
(redesigned) / `legacy.openShop` (fallback); `accept_quest` / `complete_quest` → real quest mutations
(Phase 6A); `show_quest_offer` → read-only `DialogueQuestSummary`; unsupported → friendly toast, no fake ok.

## Shop session state
UI-only `shopSelectionReducer` (source / goodId / itemKey / quantity). All authoritative data
(goods, inventory, gold, reputation, prices) stays in React Query — never copied locally. Selection is
resolved against live data each render, so a sold-out / sold item drops to no-selection.

## Query keys
`vendor(vendorId, buyerId)`, `reputation(holderId, towardId)` (both include buyer + vendor),
plus existing `inventory(id)`, `needs(id)`, `quests(id)`.

## buy / sell / use-item data flow
`useBuy/useSell/useUseItem` (`shop-mutations`). Server response is the sole authority; no optimistic
gold/inventory mutation. On success they invalidate exactly the affected queries:
buy/sell → vendor + inventory + quests; use-item → inventory + needs + quests. Errors map via
`shop-errors` (spec aliases `too_far`/`different_map` → real `out_of_range`/`cross_map`);
`out_of_range`/`cross_map` close the shop and resume the world.

## Reputation pricing
Shows base price + reputation delta + effective unit (from vendor payload `basePrice` /
`effectiveUnitPrice`; tolerates their absence). Tier badge friendly/neutral/wary from the server —
never recomputed. Background is **fully code-drawn CSS** (the baked `shop-window-frame.png` was dropped
because its 9-slice `fill` stretched baked decorations behind the content).

## Quest presentation states (Phase 6A)
`offered` / `accepted` / `completed` are server-authoritative. UI derives `ready_to_complete` from the
real inventory (fetch/deliver: item owned ⇒ `possibly_ready`; talk: server-only ⇒ stays in_progress).
Never written back; the server's `condition_unmet` is final. No fabricated target quantities; descriptions
are never parsed.

## accept / complete data flow
`useAcceptQuest` → invalidate quests + toast「新任务」+ auto-track. `useCompleteQuest` → invalidate
quests + inventory (gold lives in InventoryInfo) + toast「任务完成 / 获得」. `condition_unmet` keeps the
dialogue open with a friendly toast.

## QuestJournal (Phase 6B)
Mounted in `ModalLayer` while `mode === quest_journal` (flag `redesignedQuestJournal`); owns the
world-pause lease for its lifetime; closes on control/map change. Categories: in_progress /
ready_to_complete (derived) / completed (offered is accepted only via dialogue, never listed). Desktop =
list + details; ≤768px = two-page list→details with a back button. Default tab favors ready_to_complete.

## Quest tracking
Role-scoped localStorage store `worldx.ui.tracked-quests.v1` (pure reducers + `useSyncExternalStore`):
≤ `MAX_TRACKED` (3) per character, auto-track on accept, prune completed/failed/missing on every quests
result, no cross-character leakage. The HUD `QuestTracker` shows only tracked, still-accepted quests;
clicking a row opens the journal.

## Interaction pause ownership
`InteractionPauseProvider` ref-counts named leases (`dialogue` / `shop` / `quest_journal`) and emits the
WorldScene `dialogue_active` signal only on the 0↔active edge — a dialogue→shop handoff never resumes the
world for a frame. `map_changed` resets all leases. Each overlay component acquires on mount / releases on
unmount.

## Input
One capture-phase arbiter (`useGameShortcuts`). `shop` / `quest_journal` modes: Esc closes (Q also closes
the journal); WASD/F/Q/E swallowed; map clicks blocked by the overlay backdrop. Q opens the redesigned
journal (flag-gated). No second global keydown listener.

## Legacy components retired
With the flags on (default): `App.tsx` does **not** mount `ShopPanel` or `QuestPanel`; single-click never
auto-opens a shop; `SystemMenu`'s quest entry and `QuestTracker` open the new journal. Legacy files remain
on disk as the flag-off fallback.

### Removable once the flags are permanent
`ShopPanel.tsx`, `QuestPanel.tsx`, and the `shopNpcId` / `questOpenSignal` App state +
`legacyActions.openShop` / `openQuestPanel` bridges.

## Tests
- Shop: selection-state + errors (pure); ShopWindow (render/select/reputation pricing/qty→total/buy-sell-use/
  pause freeze-resume/error-close/control-close).
- Quests: adapter, derived-state, dialogue-options, errors, tracking-store (pure); QuestJournal
  (categorization/track toggle/freeze-resume); QuestTracker (tracked-only, cap, prune).
- Dialogue: enrichment injects view-goods/accept-quest, merges shop+quest, none for non-vendor/non-giver.
- Cross-feature: every mutation invalidates the right queries (`cross-feature-invalidation.test`).
- Arbiter: Q opens the journal and is not withheld from Phaser.

## Known gaps / remaining
- **Browser E2E (Playwright) + responsive screenshots** are not yet automated here: the shop opens via
  LLM-generated player dialogue (DeepSeek), which isn't deterministic/offline, so a CI E2E needs a seeded
  vendor/quest world + a dialogue stub. Manual verification path: load a world with `config/vendors.json`
  (e.g. the bundled 当铺 world → 王掌柜), possess a character, F → 看看商品, and Q for the journal.
- Demo enablement: `library/worlds/*/config/vendors.json` added so the bundled worlds have merchants.
- Combat HUD untouched (out of scope, Phase 7).
