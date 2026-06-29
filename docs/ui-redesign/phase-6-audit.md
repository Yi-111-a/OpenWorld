# Phase 6 Audit — Quest Dialogue Closed Loop, QuestJournal, Tracking

> Companion to **[phase-5-6-audit.md](./phase-5-6-audit.md)**, which already enumerates the
> server quest API + the existing client query / dialogue plumbing. This file records the
> **Phase 6 specific** decisions: what new wiring is required, what stays untouched, and the
> design of the new domain layer + QuestJournal. Every API shape, error code and field is
> quoted from live source — **nothing inferred**.

---

## 0. What is already in place vs. what Phase 6 adds

Phase 4/5 left the architecture ready for quests:

- `QuestInfo` / `QuestListResult` / `QuestActionResult` types (`client/src/types/api.ts:232-255`).
- `apiClient.getQuests`, `acceptQuest`, `completeQuest` (`api-client.ts:401-420`).
- `useQuests(characterId)` query hook (`quest-queries.ts`, key `["quests", id]`, staleTime 10s, refetch 20s).
- `DialogueAction` includes `show_quest_offer`, `accept_quest`, `complete_quest` (`dialogue-types.ts:58-66`).
- `DialogueKind` includes `quest_offer`, `quest_complete` + they appear in `ACTIVE_DIALOGUE_KINDS`.
- `DialogueContext.questId` field exists for context-driven options.
- `buildContextOptions` already emits an accept/decline pair for `quest_offer + ctx.questId` (`dialogue-actions.ts:77-86`), but the option is **always disabled** (`canAcceptQuest: false`).
- `DialogueActionAdapter` falls through to `notifyUnsupported()` for `accept_quest` / `complete_quest` (`DialogueActionAdapter.tsx:42-48`).
- `DialogueEnrichment` runs on every player dialogue but only emits **shop** options — quest options not yet emitted.
- `InteractionUiProvider` already owns `quest_journal` interaction mode + `openQuestJournal`/`closeQuestJournal` (`InteractionUiProvider.tsx:39-40, 93-96, 111-112`).
- `InteractionPauseProvider` already supports `"quest_journal"` as a `PauseOwner` (`InteractionPauseProvider.tsx:22`).
- `useGameShortcuts` already routes the `quest_journal` interaction-mode keys (`Esc` closes, `Q` toggles closed, `WASD/F/Q/E` swallowed) — `useGameShortcuts.ts:115-134`.
- `shortcut-priority.ts` already includes `quest_journal` in the OVERLAY_MODES + priority order.
- `uiFeatures.redesignedQuestJournal: true` + dev override key `worldx.ui.redesignedQuestJournal.v1` + `isRedesignedQuestJournalEnabled()` (`ui-features.ts:19-25, 58-61`).
- `QuestTracker` Phase 2 component exists at `components/hud/QuestTracker.tsx` showing up to 3 `status === "accepted"` quests, clicking opens the legacy panel (`legacy.openQuestPanel()`).
- `ControlledCharacterHud` quest button currently calls `legacy.openQuestPanel()` (`ControlledCharacterHud.tsx:137`).
- Asset library has the entire wood quest art set (`worldx-wood-assets.ts: quests.*`): `questJournalFrame` (9-slice), `questRowNormal/Hover/Selected/Completed`, `questSectionInactive/Active` (tabs), `questObjectiveRow`, `questRewardFrame`, `questTrackButton`, plus icons `iconQuestActive/Collect/Deliver/Talk/Complete/iconTrackPin`.

Phase 6 must therefore deliver the missing wiring **without** changing the server contract,
the api-client method signatures, the dialogue event bus, the dialogue session model, or
the redesigned shop. The remaining work decomposes as:

1. A first-class quest **domain layer** (adapter, derived presentation state, role-scoped tracking).
2. Dialogue **option enrichment for quests** mirroring the Phase 5 vendor path — emit accept/complete options only when real quest data backs them.
3. Wire `accept_quest` / `complete_quest` actions in `DialogueActionAdapter` to call the real mutations, refresh queries, and toast real rewards.
4. A wood **QuestJournal** that is the new home of the journal view, mounted in `ModalLayer` while `mode === "quest_journal"`.
5. Replace the `legacy.openQuestPanel()` callsites (Q shortcut, HUD button, tracker clicks) with `interactionActions.openQuestJournal()`. Stop mounting `QuestPanel` when the feature flag is on.
6. Quest tracking store (role-scoped, max 3, localStorage v1) feeding the existing `QuestTracker`.

---

## 1. Real quest data — fields, error codes, completion authority

(Cross-reference `phase-5-6-audit.md §1.7–1.9`. Re-stated here verbatim from source so Phase 6 reviewers don't have to hunt.)

### 1.1 `QuestInfo` (client) — `client/src/types/api.ts:232-242`
```ts
{ id: string;
  giverId: string;
  type: "fetch" | "deliver" | "talk";
  itemName?: string;
  targetId?: string;
  title: string;
  description: string;
  rewardGold: number;
  status: "offered" | "accepted" | "completed" | "failed"; }
```
**No quantity field.** Fetch/deliver are single-item presence checks server-side. The UI
must never parse counts from `title` / `description`.

### 1.2 `QuestListResult` / `QuestActionResult` — same file 243-255
```ts
QuestListResult  = { characterId: string; quests: QuestInfo[]; };
QuestActionResult = { ok: boolean; code?: string; error?: string;
                      eventId?: string; rewardGold?: number;
                      gold?: number; quests?: QuestInfo[]; };
```
Accept returns `{ok,eventId,quests}` only; complete additionally returns `rewardGold,gold,inventory` (the api-client preserves the raw JSON shape; the `inventory` field is present on success).

### 1.3 Real server error codes
- `POST /api/quest/accept` → `not_found | not_offered | cross_map | self_giver | already_completed | low_reputation | not_controlled`.
- `POST /api/quest/complete` → `not_found | not_accepted | cross_map | already_completed | condition_unmet | not_controlled`.

The spec lists alias names (`quest_not_found`, `missing_items`, `too_far`, `different_map`,
`target_unavailable`, `wrong_character`) — none of these are emitted by the server. The
Phase 6 quest error mapper must **alias spec names → real codes**, same pattern as
`shop-errors.ts`.

> `missing_items` is a spec-only alias. The real code for "ingredients missing" is
> `condition_unmet`, which subsumes fetch (no item), deliver (no item / wrong location)
> and talk (no qualifying conversation) failures. The UI must therefore not pretend to
> know *why* a complete failed beyond what the code says.

### 1.4 Visibility (`server/src/services/quest-service.ts:172-198`)
- `offered` quests are visible to a character only when the character is on the same map as the giver. Cross-map → invisible.
- `accepted` / `completed` are always visible to the receiver.
- `giverId === characterId` → invisible (you cannot see your own quests).
- A character has its own `quest_progress` row for every quest, keyed `(questId, receiverId)`.

### 1.5 Completion authority
Server only. Conditions per `phase-5-6-audit.md §1.9`:
- `fetch` = item present (consumed on success).
- `deliver` = item present **and** ≤96px from `targetId` (consumed).
- `talk` = the receiver has dialogued with `targetId`.

The client must never declare a quest "ready_to_complete" with certainty; only a
heuristic "possibly_ready" hint is allowed (see §3).

---

## 2. Quest domain layer (new, `client/src/ui/quests/`)

A self-contained domain layer for Phase 6 — no React, no IO, no fetching. The shape is:

| File | Responsibility |
|---|---|
| `quest-types.ts` | `QuestViewModel`, `QuestPresentationState`, `QuestCompletionHint`. |
| `quest-adapter.ts` | `toQuestViewModel(real: QuestInfo, deps)` — never invents missing fields. |
| `quest-derived-state.ts` | `presentationStateFor`, `completionHintFor` (server status > inventory hint > unknown). |
| `quest-utils.ts` | `objectiveText`, `progressText` (only when fields actually exist), display selectors. |
| `quest-query-hooks.ts` | `useQuestsView(controlledId)` — single source consuming `useQuests`, never copying into state. |
| `quest-mutations.ts` | `useAcceptQuest` / `useCompleteQuest` (TanStack Query mutations, invalidate the right keys). |
| `quest-tracking-store.ts` | Role-scoped, max-3, localStorage `worldx.ui.tracked-quests.v1`. |

Presentation states:
```
QuestPresentationState = "offered" | "in_progress" | "ready_to_complete" | "completed"
```
* `offered` ↔ `serverStatus === "offered"`.
* `completed` ↔ `serverStatus === "completed"`.
* `accepted` → `in_progress` unless `completionHintFor` returns `possibly_ready`, in which
  case `ready_to_complete` (UI hint only — server still adjudicates).
* `failed` (server-allowed) → treated as terminal; Phase 6 surfaces it as a read-only
  "completed (failed)" tag and never offers complete. (No new UX flow.)

Completion hint:
```ts
{ state: "unknown" | "not_ready" | "possibly_ready"; reason?: string }
```
* fetch + has `itemName` + inventory item with that name → `possibly_ready`.
* deliver + has `itemName` + inventory item with that name → `possibly_ready`. The location
  check (≤96px from targetId) is **never** performed on the client — only the server can.
* talk → `unknown`. We cannot tell if the receiver has dialogued with the target.
* When inventory query is loading or errored → `unknown` (never `not_ready`).

---

## 3. Dialogue quest enrichment

Mirror the Phase 5 vendor path (`DialogueEnrichment.tsx` + `dialogue-enrichment.ts`):

1. In a live `player_active` session, resolve the NPC id (`resolveDialogueNpcId`).
2. Read `useQuests(controlledId)` (the same query the tracker uses — **no second cache**).
3. Filter to quests where `giverId === npcId`. Split by `serverStatus`:
   * `offered` → `acceptable[]`
   * `accepted` → `completable[]` (per derived hint; otherwise still offered as "report back")
   * `completed` → skip (no re-completion option).
4. `buildQuestDialogueOptions(npcId, acceptable, completable, t, caps)` (new pure helper):
   * 1 `acceptable`, 0 `completable` → `[ask_about_quest, leave]` → choosing opens the quest summary embedded in the dialogue.
   * 0 / 1+ — emit explicit accept/complete options keyed by `questId` (no silent first-match).
   * Multiple of same kind → emit a quest-picker option group (each option carries its `questId`).
5. `setOptions(...)` runs at most **once per session** (matches Phase 5 enrichedFor ref).

The Phase 5 pattern guarantees: no synthetic options when there is no real backing data;
no double mutation on the same session.

> The existing `buildContextOptions(... session.kind === "quest_offer" && ctx?.questId)`
> emits the *single-quest* accept/decline pair for server-pushed `quest_offer` dialogues.
> The server never actually emits a `quest_offer` dialogue today (Phase 4 audit), but the
> code path remains correct for future use. Phase 6 keeps it AND adds the
> `player_active` enrichment.

---

## 4. DialogueActionAdapter — Phase 6 wiring

`accept_quest` (was unsupported):
1. Guard: `controlledCharacterId` must equal the action's "owner" (we always pass the
   currently-controlled character id; the server also rejects with `not_controlled`).
2. Pending guard: a per-action `pendingActions: Set<string>` keyed by `questId` (avoid
   double-fire while the network is in flight).
3. Call `useAcceptQuest.mutateAsync({ questId, characterId })`.
4. Success: invalidate `queryKeys.quests(characterId)` (mutation does this). Toast
   `ui.quest.newQuest` + quest title. Auto-track if under the cap. Keep the dialogue
   session — return `{ ok: true }` so it does not close. The NPC's follow-up turn already
   arrived; the player can step away with Esc.
5. Failure: map code via `quest-errors.ts`, surface a toast, keep the session. Return
   `{ ok: false, errorKey }`.

`complete_quest`:
1. Same pending guard, keyed on `questId`.
2. Call `useCompleteQuest.mutateAsync`.
3. Success: server returns `{ rewardGold, gold, inventory, quests }`. Mutation
   `onSuccess` invalidates `quests(id)` and `inventory(id)`. Adapter then toasts
   `ui.quest.questCompleted` + title + reward; removes the quest from the tracking store.
4. Failure: map code, toast, keep session.

`show_quest_offer`: remains a `{ ok: true }` (the embedded summary already renders).

The adapter receives the **mutations** via props (or via hooks inside the component), not
via a global. To stay testable, we factor the pure logic into a new `quest-actions.ts`
mirror of `dialogue-actions.ts` and let the adapter wire it to React Query.

---

## 5. Quest error mapping

A new `client/src/ui/quests/quest-errors.ts` (mirrors `shop-errors.ts` exactly):

```ts
export function questErrorI18nKey(code?: string): string {
  switch (code) {
    case "not_found":          return "ui.quest.errors.notFound";
    case "not_offered":        return "ui.quest.errors.notAccepted";
    case "not_accepted":       return "ui.quest.errors.notAccepted";
    case "already_completed":  return "ui.quest.errors.alreadyCompleted";
    case "condition_unmet":    return "ui.quest.errors.missingItems"; // spec alias
    case "cross_map":          return "ui.quest.errors.differentMap";
    case "self_giver":         return "ui.quest.errors.wrongCharacter";
    case "low_reputation":     return "ui.quest.errors.lowReputation";
    case "not_controlled":     return "ui.quest.errors.notControlled";
    case "network_error":      return "ui.quest.errors.network";
    default:                   return "ui.quest.errors.generic";
  }
}
```
`condition_unmet` is the only code the server emits for "you don't have the item / right
place / haven't talked yet". The UI cannot disambiguate; the message is
"你还没有准备齐完成委托所需的物品。"/"You haven't met the conditions yet." — purposely vague.

---

## 6. Query invalidation map (Phase 6)

| Trigger | Invalidates |
|---|---|
| `useAcceptQuest.onSuccess`     | `quests(characterId)` |
| `useCompleteQuest.onSuccess`   | `quests(characterId)` + `inventory(characterId)` (gold lives inside `InventoryInfo`) |
| `useBuy.onSuccess` *(already)* | `vendor`, `inventory`, `quests` — quest fetch progression covered |
| `useSell.onSuccess` *(already)*| same |
| `useUseItem.onSuccess` *(already)*| `inventory`, `needs`, `quests` |
| `map_changed`                  | no quest invalidation (server visibility handles it) |
| `control_changed`              | no invalidation needed — the query key already includes the character id |

There is **no** `["gold"]` query in this codebase; gold is part of `InventoryInfo.gold`,
served by `["inventory", id]`. Phase 6 must therefore invalidate `inventory` to refresh
gold after a complete.

---

## 7. Tracking store contract

```ts
// localStorage key: worldx.ui.tracked-quests.v1
// Per-character buckets, max 3 ids each.
// { "<characterId>": ["q1", "q2"], ... }
```

Operations (pure, with a localStorage adapter injected for tests):
* `loadTracking()` → `Record<string, string[]>` (best-effort; on parse error → `{}`).
* `getTrackedFor(state, characterId)` → `string[]`.
* `toggleTracked(state, characterId, questId)` → next state. Caps at 3; if over, the
  caller must explicitly drop another id first (UI exposes "untrack").
* `pruneAgainst(state, characterId, quests)` → drops ids that no longer exist or are
  `completed` / `failed`. Run on every quests-query result so stale ids self-clean.
* `autoTrackOnAccept(state, characterId, questId)` → adds the id if not over the cap. If
  at cap, leaves the state untouched and returns a `reachedLimit: true` flag the UI uses
  to toast `ui.quest.trackingLimit`.

The store is a Zustand-free hook over `useSyncExternalStore` so React subscribes only on
relevant changes. The store **only holds ids**, never full quest data (rule §26.4).

---

## 8. QuestJournal component map

`client/src/ui/components/quests/`:

* `QuestJournal.tsx` — main overlay. Mounted by `ModalLayer` when `mode === "quest_journal"`. Holds the InteractionPause lease (`acquire("quest_journal")` on mount, `release` on unmount). Listens to `map_changed` via the existing `InteractionPauseProvider` reset.
* `QuestJournal.css` — wood layout; responsive breakpoints at 768 / 1024 / 1280 / 1920.
* `QuestJournalTabs.tsx` — Wood plaque tabs (`questSectionInactive/Active`). Categories: in_progress / ready_to_complete / completed.
* `QuestJournalList.tsx` — Virtualised list of `QuestListItem`s.
* `QuestListItem.tsx` — Row (`questRowNormal/Hover/Selected/Completed`).
* `QuestDetails.tsx` — Right-pane detail (title, description, giver name resolved via `useCharactersList`, type label, objective, real progress only when data justifies it, reward, tracking button).
* `QuestObjective.tsx` — Wood `questObjectiveRow` strip. Shows `objectiveText(quest)` — never a fake progress bar.
* `QuestReward.tsx` — Wood `questRewardFrame`, shown ONLY when `rewardGold > 0`.
* `QuestStatusBadge.tsx` — One-line status pill (in_progress / ready_to_complete / completed).
* `QuestEmptyState.tsx` — Empty-state for each tab.

Responsive plan:
- **≥1280**: 2-col layout (list | details).
- **1024**: same, slightly narrower list.
- **<768**: 2-page (list → details → back) inside a near-full-screen modal.
- Esc: in 2-page mobile view, first Esc returns to list, second Esc closes the journal.

---

## 9. Where to mount

`GameUiRoot.tsx` already wires the redesigned dialogue stack with `DialogueEnrichment`
inside `DialogueSessionProvider`. Phase 6 adds:
* `<QuestDialogueEnrichment />` — new, sibling of `<DialogueEnrichment />`, also inside the session provider. Only fires when there is a live `player_active` session and the NPC has at least one relevant quest in the cached `useQuests(controlled)` data.
* `<QuestJournalRoot />` — mounted inside `ModalLayer` (current home of `PixelModal` overlays). Renders `<QuestJournal />` iff `mode === "quest_journal"` and `isRedesignedQuestJournalEnabled()`.

`AppContent` (legacy) continues to mount the old `QuestPanel` only when
`isRedesignedQuestJournalEnabled() === false`. The dev override key
`worldx.ui.redesignedQuestJournal.v1=0` provides a one-click fallback for regression
comparison without redeploying.

---

## 10. Q shortcut + button rerouting

* `useGameShortcuts.ts:165-167` currently runs `lg.openQuestPanel()` on `openQuests`.
  Phase 6 replaces with a route that:
  * When `isRedesignedQuestJournalEnabled()` is true → `interactionActions.openQuestJournal()`. Toggles closed if already in `quest_journal` mode (the close path is already wired in the same effect, lines 122-127).
  * When false → keep `lg.openQuestPanel()` (legacy fallback).
* `ControlledCharacterHud.tsx:137` (quest button) — same routing.
* `QuestTracker.tsx:55-58` (row click) — same routing + selects the quest in the journal.

---

## 11. Old QuestPanel mount removal

`QuestPanel` is mounted in `App.tsx` (per phase-5-6-audit.md §3.3). With
`isRedesignedQuestJournalEnabled() === true` we:
* Skip rendering the legacy panel entirely (just like the shop flag does for `ShopPanel`).
* Do NOT call `legacy.openQuestPanel()` from any code path (Q, HUD, tracker).
* Leave the legacy file in place (rule §22 — to be deleted in a later cleanup pass).
* Drop the redundant `questOpenSignal` nonce state from `App.tsx` only behind the flag;
  for safety we keep the prop the legacy panel reads but never bump it.

The legacy panel reads `window.__WX_CONTROL__` directly. The new journal reads
`useControlledCharacterId()` instead — same data, single React-tree source.

---

## 12. Test coverage plan

New files:
* `quest-adapter.test.ts` — single + multi quest, missing optional fields, type mapping.
* `quest-derived-state.test.ts` — every (status × type × inventory) combination, server-status precedence.
* `quest-tracking-store.test.ts` — add / remove / cap / prune / role-scope / localStorage round-trip.
* `quest-errors.test.ts` — every code in the spec list aliases correctly.
* `quest-dialogue-options.test.ts` — pure builder covering all four NPC cases.
* `useAcceptQuest.test.tsx` / `useCompleteQuest.test.tsx` — pending guard, optimistic-free, real-response refresh, error keeps session.
* `QuestJournal.test.tsx` — render + tab switching + empty / loading / error states.
* `QuestTracker.test.tsx` (extend) — role isolation, max-3, completed removal, ready_to_complete highlight, no fake progress.

End-to-end (Playwright) added in Phase 6C — 7 flows per the spec.

---

## 13. Files / lines actually inspected when writing this audit

`client/src/types/api.ts` (1-307); `client/src/ui/services/api-client.ts` quest methods
(401-420); `client/src/ui/queries/quest-queries.ts`; `client/src/ui/queries/query-keys.ts`;
`client/src/ui/queries/inventory-queries.ts`; `client/src/ui/queries/character-queries.ts`;
`client/src/ui/dialogue/dialogue-types.ts`; `client/src/ui/dialogue/dialogue-actions.ts`;
`client/src/ui/dialogue/dialogue-adapter.ts`; `client/src/ui/dialogue/dialogue-enrichment.ts`;
`client/src/ui/dialogue/DialogueEnrichment.tsx`;
`client/src/ui/dialogue/DialogueSessionProvider.tsx`;
`client/src/ui/dialogue/dialogue-session-controller.ts`;
`client/src/ui/state/InteractionUiProvider.tsx`; `client/src/ui/state/InteractionPauseProvider.tsx`;
`client/src/ui/input/shortcut-priority.ts`; `client/src/ui/input/useGameShortcuts.ts`;
`client/src/ui/components/dialogue/DialogueBox.tsx`;
`client/src/ui/components/dialogue/DialogueActionAdapter.tsx`;
`client/src/ui/components/dialogue/DialogueQuestSummary.tsx`;
`client/src/ui/components/hud/QuestTracker.tsx`;
`client/src/ui/components/hud/ControlledCharacterHud.tsx`;
`client/src/ui/panels/QuestPanel.tsx`;
`client/src/ui/hooks/useHudLegacyActions.tsx`;
`client/src/ui/layout/hud-legacy-actions.ts`;
`client/src/ui/layout/GameUiRoot.tsx`;
`client/src/ui/theme/worldx-wood-assets.ts` (quests section);
`client/src/ui/config/ui-features.ts`; `client/src/i18n/en.json` lines 420-510;
`client/src/ui/shop/shop-mutations.ts` (pattern reference);
`client/src/ui/shop/shop-errors.ts` (pattern reference);
`client/src/ui/dialogue/__tests__/{dialogue-actions,dialogue-enrichment,DialogueEnrichment}.test.{ts,tsx}`
(testing patterns);
server-side: `phase-5-6-audit.md §1.7-1.9` already enumerates
`server/src/api/routes/quests.ts`, `server/src/services/quest-service.ts`,
`server/src/core/quests.ts`, `server/src/store/quest-store.ts`, `server/src/types/quest.ts`.

---

## 14. Explicit non-goals for Phase 6

- No abandonment endpoint (server doesn't expose one).
- No ShopWindow / CombatPanel changes.
- No memory / event-feed redesign.
- No Phaser changes.
- No new bus events. No new global window key. Tracking is in localStorage + memory only.
- No "available" quests tab in the journal by default (server `offered` visibility already
  constrains it; making them remote-acceptable would violate §13's rule that quests can
  only be accepted via NPC dialogue).
- No second quests cache. The Phase 6 hooks all consume the single `useQuests(id)` query.
