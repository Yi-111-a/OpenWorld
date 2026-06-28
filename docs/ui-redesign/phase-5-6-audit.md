# Phase 5–6 Audit — Shop & Quest Closed Loop (real code)

> Source of truth: read directly from `server/src/api/routes/*`, `client/src/ui/services/api-client.ts`,
> `client/src/types/api.ts`, the React Query layer, the legacy `ShopPanel`/`QuestPanel`, and the
> Phase 3/4 dialogue + interaction + world-pause systems. **No field below is guessed.** Every shape
> is quoted from the live source at the commit this file was added.

---

## 0. Branch / build facts

- Client: `client/` — Vite + React 19 + `@tanstack/react-query@5`, i18next. Scripts:
  `test` (`vitest run`), `typecheck` (`tsc --noEmit`), `typecheck:test` (`tsc -p tsconfig.test.json`),
  `build` (`tsc && vite build`).
- Redesigned HUD is gated by `client/src/ui/config/ui-features.ts`
  (`redesignedPersistentHud`, `redesignedDialogueBox`, both `true`).
- **Backend contract is frozen** for this work (CLAUDE.md §5). We only consume it.

---

## 1. Server API contracts (consume only — DO NOT modify)

Routes live in `server/src/api/routes/{economy,needs,quests,reputation}.ts`. Two response idioms:

- **Read endpoints** (`GET vendor/inventory/needs/quests/reputation`) → HTTP error status on failure.
- **Transaction endpoints** (`POST buy/sell/use-item/quest.accept/quest.complete`) → always JSON with
  `{ ok: boolean, code?: string, error?: string, ...payload }`. **The `code` field is the authority** for
  gameplay failures (409). The client api-client returns the raw JSON for these (does NOT throw on `ok:false`).

### 1.1 `GET /api/vendor/:npcId?buyerId=<id>`
A character **is a vendor iff** the server has vendor stock for it. Non-vendor → **404** `{ error: "no vendor: <npcId>" }`.
Success:
```jsonc
{
  "npcId": string,
  "occupation": string,
  "goods": [
    { "goodId": string, "name": string, "kind": string,
      "unitPrice": number,          // base, pre-reputation
      "qty": number,
      "basePrice": number,          // == unitPrice
      "effectiveUnitPrice": number  // reputation-adjusted (Phase 8)
    }
  ],
  "buyerGold": number | null,       // null when buyerId absent
  "reputation": { "score": number, "tier": "friendly"|"neutral"|"wary", "label": "友好"|"中立"|"戒备" } | null
}
```
> **Vendor detection is server-driven only.** The client has no role/occupation heuristic. Detection = call
> `getVendor`; a thrown/404 means "not a merchant". Pricing fields `basePrice`/`effectiveUnitPrice` are optional
> (back-compat) so the UI must tolerate their absence.

### 1.2 `GET /api/inventory/:characterId`
```jsonc
{ "characterId": string, "gold": number, "slots": number /* 12 */,
  "items": [ { "id": string, "ownerId": string, "kind": string, "name": string, "qty": number } ] }
```
> Item identity = `id` (NOT index, NOT name). Item label = `name`. Trade/use APIs key on **`name`+`kind`**.

### 1.3 `GET /api/needs/:characterId`
```jsonc
{ "characterId": string, "hp": number, "stamina": number, "max": number /* 100 */ }
```

### 1.4 `POST /api/buy`  → body `{ buyerId, npcId, goodId, qty? /* default 1 */ }`
Success: `{ ok:true, eventId, buyerId, npcId, goldAfter, vendor:<VendorInfo>, inventory:<Item[]> }`
Error `code` ∈ `bad_request | cross_map | out_of_range | not_found | insufficient_stock | insufficient_gold | inventory_full | not_controlled`.

### 1.5 `POST /api/sell` → body `{ sellerId, npcId, itemName, itemKind, qty? }`
Success: `{ ok:true, eventId, goldAfter, inventory:<Item[]> }`. **No vendor block returned** (re-fetch vendor after).
Sell unit price fixed server-side (3g). Error `code` ∈ `bad_request | cross_map | out_of_range | not_found | insufficient_items | not_controlled`.

### 1.6 `POST /api/use-item` → body `{ characterId, itemName, itemKind }`
Success: `{ ok:true, eventId, needs:{hp,stamina,max}, used:{itemName,itemKind,stat,amount}, inventory:<Item[]> }`.
Error `code` ∈ `not_controlled | not_owned | not_usable`.
> Usability is server-decided by name/kind heuristic; client must NOT show fake recovery numbers ahead of the response.

### 1.7 `GET /api/quests?characterId=<id>`
```jsonc
{ "characterId": string,
  "quests": [
    { "id": string, "giverId": string, "type": "fetch"|"deliver"|"talk",
      "itemName"?: string, "targetId"?: string,
      "title": string, "description": string, "rewardGold": number,
      "status": "offered"|"accepted"|"completed" } ] }   // client type also allows "failed"
```
Visibility: `offered` only when giver is on the same map; `accepted`/`completed` always visible.
**No target-quantity field exists** — fetch/deliver are single-item presence checks. Never parse counts from description.

### 1.8 `POST /api/quest/accept` → body `{ questId, characterId }`
Success: `{ ok:true, eventId, quests:<Quest[]> }`.
Error `code` ∈ `not_found | not_offered | cross_map | self_giver | already_completed | low_reputation | not_controlled`.

### 1.9 `POST /api/quest/complete` → body `{ questId, characterId }`
Success: `{ ok:true, eventId, rewardGold, gold, inventory:<Item[]>, quests:<Quest[]> }`.
Error `code` ∈ `not_found | not_accepted | cross_map | already_completed | condition_unmet | not_controlled`.
Completion conditions (server authority): `fetch` = item present (consumed); `deliver` = item present AND ≤96px of `targetId` (consumed); `talk` = has dialogued with `targetId`.

### 1.10 `GET /api/reputation?holderId=&towardId=`
`{ holderId, towardId, score, tier:"friendly"|"neutral"|"wary", label:"友好"|"中立"|"戒备" }`.
Tiers: score ≥ 25 friendly; ≤ -25 wary; else neutral.

### 1.11 Full gameplay error-code set
`bad_request, not_found, not_controlled, cross_map, out_of_range, insufficient_stock, insufficient_gold,
insufficient_items, inventory_full, not_owned, not_usable, not_offered, not_accepted, self_giver,
already_completed, condition_unmet, low_reputation`. (Plus client-synthesised `network_error`.)
> Spec names `too_far`/`different_map`/`target_unavailable`; the **real** codes are `out_of_range`/`cross_map`.
> The shop error map must alias spec names → real codes.

---

## 2. Client data layer (`api-client.ts`, types, queries)

### 2.1 api-client methods (exact signatures)
| Method | Signature | Returns |
|---|---|---|
| `getVendor` | `(npcId, buyerId?)` | `VendorInfo` (throws on 404) |
| `getInventory` | `(characterId)` | `InventoryInfo` |
| `getNeeds` | `(characterId)` | `NeedsInfo` |
| `getQuests` | `(characterId)` | `QuestListResult` |
| `getReputation` | `(holderId, towardId)` | `ReputationInfo & {holderId,towardId}` |
| `buy` | `(buyerId, npcId, goodId, qty=1)` | `BuyResult` (no throw on `ok:false`) |
| `sell` | `(sellerId, npcId, itemName, itemKind, qty=1)` | `BuyResult` |
| `useItem` | `(characterId, itemName, itemKind)` | `UseItemResult` |
| `acceptQuest` | `(questId, characterId)` | `QuestActionResult` |
| `completeQuest` | `(questId, characterId)` | `QuestActionResult` |

Read helpers throw `Error` on non-2xx; transaction helpers return raw JSON (check `.ok` / `.code`).

### 2.2 Types (`client/src/types/api.ts`)
`VendorGoodInfo{goodId,name,kind,unitPrice,qty,basePrice?,effectiveUnitPrice?}`,
`VendorInfo{npcId,occupation,goods,buyerGold,reputation?}`,
`InventoryItemInfo{id,ownerId,kind,name,qty}`, `InventoryInfo{characterId,gold,slots,items}`,
`BuyResult{ok,code?,error?,goldAfter?,vendor?,inventory?}`,
`NeedsInfo{characterId,hp,stamina,max}`, `UseItemResult{ok,code?,error?,needs?,inventory?}`,
`QuestInfo{id,giverId,type,itemName?,targetId?,title,description,rewardGold,status}`,
`QuestListResult{characterId,quests}`, `QuestActionResult{ok,code?,error?,eventId?,rewardGold?,gold?,quests?}`,
`ReputationInfo{score,tier,label}`.

### 2.3 Query keys (`query-keys.ts`)
```ts
world:["world"], worldTime:["worldTime"], characters:["characters"],
character:(id)=>["character",id], needs:(id)=>["needs",id],
inventory:(id)=>["inventory",id], quests:(id)=>["quests",id]
```
**Missing**: `vendor` and `reputation` keys → Phase 5A adds `vendor:(vendorId,buyerId)` and
`reputation:(holderId,towardId)` (both must include character + vendor ids, §24).

### 2.4 Existing hooks
- `useInventory(id)` key `inventory(id)`, staleTime 5s, refetch 15s.
- `useNeeds(id)` key `needs(id)`, staleTime 1s, refetch 2s; side-effect emits `needs_update`.
- `useQuests(id)` key `quests(id)`, staleTime 10s, refetch 20s.
- `useCharacterDetail(id)`, `useCharactersList()`.
- **No `useReputation` / no `useVendor` hook yet.**

### 2.5 Controlled character
`useControlledCharacterId(): string|null`. Live pixel pos from `window.__WX_CONTROL__ {id,x?,y?}`.
Server-canonical `mapId/x/y` from `useCharactersList()` entry (`CharacterInfo`).

---

## 3. Legacy ShopPanel / QuestPanel (to be retired)

### 3.1 `ShopPanel.tsx`
- Calls: `getVendor`, `getInventory`, `buy(...,1)`, `sell(...,1)`, `useItem`.
- Local state: `buyerId, vendor, inventory, status, loading`.
- Listens `control_changed`; emits `needs_refresh` after `useItem`.
- Redesigned-HUD mount: `App.tsx:512` `selectedCharId={shopNpcId}`, opened by `legacyActions.openShop(npcId)`
  (set in `legacyActions` at `App.tsx:448`), closed via `setShopNpcId(null)`. Renders `null` until vendor loads.
- Legacy-HUD mount: `App.tsx:587` `selectedCharId={selectedCharId}` → **single-click auto-open** (must die under flag).

### 3.2 `QuestPanel.tsx`
- Calls: `getQuests`, `acceptQuest`, `completeQuest`. State: `controlledId, open, quests, status`.
- Redesigned mount: `App.tsx:514` `openSignal={questOpenSignal}` (nonce from `legacyActions.openQuestPanel`).
- Legacy mount: `App.tsx:589` self-toggle button.

### 3.3 App mounting state
`shopNpcId`(114), `questOpenSignal`(117), `worldMapOpenSignal`(118), `godOpen`(115), `sandboxOpen`(116),
`selectedCharId`(84). `useNewHud`(108) / `useDialogueBox`(112) gate branches.

---

## 4. Dialogue system (Phase 4)

- **Types** (`dialogue-types.ts`): `DialogueAction` already includes `open_shop{npcId}`,
  `show_quest_offer{questId}`, `accept_quest{questId}`, `complete_quest{questId}`, `attack`, `custom`,
  `continue`, `close`. `DialogueContext{vendorId?,questId?,combatTargetId?,returnMode?}`. `DialogueKind`
  includes `merchant_intro`, `quest_offer`, `quest_complete`. `DialogueSession.options` + `.context` exist.
- **Adapter** (`dialogue-adapter.ts`): normalizes server `dialogue` events. **Never sets `context`** and
  `classifyDialogueEvent` only returns `player_active`/`npc_ambient`. → merchant_intro/quest kinds are NOT
  produced by the server path. **Therefore Phase 5/6 must enrich a live player session client-side.**
- **Option builder** (`dialogue-actions.ts` `buildContextOptions`): keyed on `session.kind` +
  `context.vendorId`/`context.questId`. `isActionSupported(action, {canOpenShop,canAcceptQuest})`.
  These pure helpers are the injection point — but only fire when kind/context are set.
- **Session provider** (`DialogueSessionProvider.tsx`): single owner of the one session. Reducer
  (`dialogue-session-controller.ts`) has `setOptions`. Provider value = `{session, advance, chooseOption, close}`
  — **does not expose `setOptions` or context-enrichment yet** (Phase 5A adds it). `chooseOption` is a no-op.
- **Box** (`DialogueBox.tsx`): renders `session.options` only when `status==="awaiting_choice"`. `executeOption`
  handles `continue`/`close` locally; everything else → `onAction(action)` (the `DialogueActionAdapter`).
- **Action executor** (`DialogueActionAdapter.tsx` `buildDialogueActionExecutor`): `open_shop` →
  `legacy.openShop(npcId)` + close session; `accept_quest|complete_quest|attack|custom` → unsupported toast.
  **Phase 5/6 rewrite this to drive the new shop mode + quest mutations.**
- **DialogueQuestSummary.tsx** exists but is **not yet rendered** by the box (Phase 6 wires it).

### World freeze/resume (the pause mechanism)
- `DialogueSessionProvider.enterMode()` → `bus.emit("dialogue_active", true)`; `exitMode()` → `false`.
- `WorldScene` holds `private dialogueFreeze`; on `dialogue_active` true it stops all sprites + skips
  `playbackController.update` (tick) and `characterMovement.updateAmbientMovement` (ambient).
- **This is a single boolean, owned by the dialogue provider.** Phase 5/6 must convert to a ref-counted
  `InteractionPauseManager` so dialogue→shop→dialogue never resumes the world for a frame (§5 of spec).
  The bus signal `dialogue_active` stays the WorldScene contract; the ref-count decides when to emit true/false.

---

## 5. Interaction mode + input arbiter (Phase 3)

- **`InteractionUiProvider`** owns `OwnedInteractionMode = exploring | character_selected | legacy_dialogue
  | character_profile` + `selectedCharacterId`. Reducer actions: select/clear/openProfile/closeProfile/
  enterLegacyDialogue/exitLegacyDialogue/returnToExploring. **No `previousMode` tracking** (exit infers from
  `selectedCharacterId`). → Phase 5/6 add `shop` + `quest_journal` owned modes (+ a remembered return mode).
- **`HudUiProvider`** owns window flags `systemMenuOpen/eventFeedOpen/legacyPanel`.
- **`shortcut-priority.ts`**: seven-mode `InteractionMode` + `resolveEffectiveMode(owned,hudFlags)` priority
  (system_menu > legacy_modal > event_feed > character_profile > legacy_dialogue > character_selected >
  exploring). `resolveShortcut` maps Esc/Q/E/F per mode. `OVERLAY_MODES` swallow shortcuts.
- **`useGameShortcuts.ts`**: the ONE capture-phase `keydown` listener. Dialogue branch (mode
  `legacy_dialogue`) routes arrows/Enter/digits/Esc to `useDialogueInputRef()` handlers and swallows
  WASD/F/Q/E. **No second global listener may be added** — shop/quest_journal modes must extend this arbiter.

### Required extensions (foundation for both phases)
1. `OwnedInteractionMode` += `"shop" | "quest_journal"`; reducer transitions per spec §4; remember return mode.
2. `InteractionMode`/`resolveEffectiveMode`/`OVERLAY_MODES` += `shop`, `quest_journal` (overlay-class, swallow
   world shortcuts; own Esc to close).
3. `useGameShortcuts` branches for the two new modes (Esc close; Q toggles journal; swallow F/WASD/map-click).
4. `InteractionPauseManager` (ref-count `acquire/release`, reset on map change/unmount) emitting
   `dialogue_active` to WorldScene; dialogue, shop, quest_journal all acquire/release through it.

---

## 6. EventBus (existing names — avoid collision)

Active names include: `control_changed, control_take, control_release, needs_update, needs_refresh,
time_update, character_clicked, sim_event, simulation_status, dialogue, dialogue_active,
player_dialogue_result, request_player_dialogue, map_changed, travel_to_map, camera_*, replay_*`, etc.
New cross-feature signals should be namespaced (e.g. `shop:opened`, `quest:tracked`) — but prefer React
Query invalidation + context state over new bus events where possible.

---

## 7. Wood assets available (Phase 1)

`worldxWoodAssets.shop.*`: `shopWindowFrame, goodsRow{Normal,Hover,Selected,Disabled}, goodsDivider,
itemSlot{Empty,Normal,Hover,Selected,Disabled}, itemDetailsFrame, inventoryCapacityFrame,
quantityStepperFrame, priceTagFrame, reputation{Friendly,Neutral,Wary,Coin}Frame, scrollbar{Track,
ThumbNormal,ThumbHover}, shopSectionTitle`.
`worldxWoodAssets.quests.*`: `questJournalFrame, questRow{Normal,Hover,Selected,Completed},
questSection{Active,Inactive}, questObjectiveRow, questRewardFrame, questTrackButton, questCompleteToast,
icon{QuestActive,QuestCollect,QuestComplete,QuestDeliver,QuestTalk,TrackPin,MapLocation}`.
`worldxWoodAssets.hud.*`: `questEntryButton, questTrackerFrame, questOfferFrame (dialogue)`.
Primitives ready: `PixelButton, PixelModal, PixelTabs, PixelDrawer, ItemSlot, QuantityStepper, StatBar,
ScrollArea, Toast/useToast, NineSliceFrame, PixelBadge`.

---

## 8. Decisions locked by this audit

- **Vendor detection** = lazy `getVendor(npcId, buyerId)` once a player dialogue with that NPC opens; 404 →
  no "view goods" option; other network error → keep dialogue normal (no shop option, no failure surfaced).
- **Shop entry** = `open_shop` action only (no single-click). Action drives a new `shop` interaction mode +
  `ShopWindow`, NOT the legacy panel. World stays frozen across dialogue→shop (ref-count, no resume frame).
- **Quest options** = derived from real `useQuests(controlledId)` filtered by `giverId/targetId == npc`;
  offered → offer/accept; accepted+(server-completable) → deliver/complete. Never optimistic.
- **Authority** = server response / React Query only. No client `setGold/setInventory/setQuestStatus`,
  no optimistic completion, no description parsing.
- **Legacy retirement** = feature flags `redesignedShopWindow`, `redesignedQuestJournal`; when on, legacy
  `ShopPanel`/`QuestPanel` are not mounted and single-click auto-open is dead.
</content>
</invoke>
