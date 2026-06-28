# API 使用地图（Phase 0）

> 全部经 `client/src/ui/services/api-client.ts`（**复用，不重写请求层**）。当前几乎都是裸 `useState + apiClient`，**未接 React Query**。
> "后续 Query Key" 为建议（Phase 2 起落地，集中到 `ui/queries/query-keys.ts`）。命令端点失败返回 `{ok:false,code,error}`。

## 只读（建议 useQuery）

| API | 当前调用组件 | 参数 | 返回 | 成功后本地处理 | 错误处理 | 后续 Query Key |
|---|---|---|---|---|---|---|
| `GET /api/world` (getWorldInfo) | App | — | WorldInfo（名/场景/语言/时间线） | setWorldInfo | console.warn | `['world','info']` |
| `GET /api/world/time` (getWorldTime) | （经 eventBus time_update 为主） | — | WorldTimeInfo | — | — | `['world','time']` |
| `GET /api/maps` (getMaps) | WorldMap | — | MultiMapInfo(maps/mapGraph) | setMaps | — | `['maps']` |
| `GET /api/characters` (getCharacters) | SidePanel(15s 轮询)、EventFeed、DialoguePanel、GodPanel、SandboxChatPanel、Timeline、CharacterDetail(names) | — | CharacterInfo[] | 各自 setState | 各自 catch | `['characters']`（**共享，消重**） |
| `GET /api/characters/:id` (getCharacterDetail) | CharacterDetail | id | CharacterDetail | setDetail | console.warn | `['character',id,'detail']` |
| `GET /api/characters/:id/memories` (getMemories) | CharacterDetail | id | MemoryEntry[] | setMemories | console.warn | `['character',id,'memories']` |
| `GET /api/characters/:id/diary` (getDiary) | CharacterDetail（按需） | id,day? | DiaryEntry[] | — | — | `['character',id,'diary',day]` |
| `GET /api/events` (getEvents) | Timeline、CharacterDetail | {limit/actor…} | SimulationEvent[] | setStoredEvents | console.warn | `['events',filter]` |
| `GET /api/needs/:id` (getNeeds) | NeedsHud(2s 轮询)、CombatPanel | id | {hp,stamina,max} | setNeeds/setHp | 静默 | `['needs',id]`（**双源需合一**） |
| `GET /api/inventory/:id` (getInventory) | ShopPanel | id | {gold,slots,items} | setInventory | — | `['inventory',id]` |
| `GET /api/vendor/:id?buyerId=` (getVendor) | ShopPanel | npcId,buyerId | {occupation,goods,buyerGold,reputation} | setVendor | 404→不显示面板 | `['vendor',npcId,buyerId]` |
| `GET /api/quests?characterId=` (getQuests) | QuestPanel | charId | {quests[]} | setQuests | 静默 | `['quests',charId]` |
| `GET /api/reputation?holderId=&towardId=` (getReputation) | （客户端已有方法，ShopPanel 经 vendor.reputation 间接用） | holder,toward | {score,tier,label} | — | — | `['reputation',holder,toward]` |
| timelines: getTimelines/getCurrentTimeline/getAllTimelinesGrouped/getTimelineEvents | TopBar、TimelineManagerModal、Timeline | — | 时间线/帧 | setState | catch | `['timelines',...]` |
| worlds: getGeneratedWorlds/getCurrentJob/getJobStatus | App、TopBar、CreateWorldPage | — | 世界列表/任务 | setState | catch | `['worlds',...]` |

## 命令 / 变更（建议 useMutation + invalidate）

| API | 当前调用组件 | 参数 | 返回 | 成功后处理 | 错误处理 | 失败后应 invalidate |
|---|---|---|---|---|---|---|
| `POST /api/control` (controlCharacter) | （经 eventBus control_take → systems 调；亦有 api 方法） | characterId | {controlledCharacterId,characters} | control_changed 广播 | — | `['characters']` |
| `POST /api/release` (releaseCharacter) | 同上 | characterId | 同上 | control_changed | — | `['characters']` |
| `POST /api/move-self` (moveSelf) | （systems/PlayerController，非 React 面板） | id,x,y,mapId? | ok | — | — | — |
| `POST /api/travel` (travel) | （经 travel_to_map → systems） | id,toMapId | ok | 场景重建 | — | `['maps']`,`['characters']` |
| `POST /api/buy` (buy) | ShopPanel | buyerId,npcId,goodId,qty | {goldAfter,vendor,inventory} | setVendor/setInventory + 状态文案 | 显示 code/error | `['vendor']`,`['inventory']`,`['reputation']` |
| `POST /api/sell` (sell) | ShopPanel | sellerId,npcId,itemName,itemKind,qty | {goldAfter,inventory} | 重新 getVendor/getInventory | 显示 code | `['vendor']`,`['inventory']` |
| `POST /api/use-item` (useItem) | ShopPanel | id,itemName,itemKind | {needs,inventory} | setInventory + emit needs_refresh | 显示 code | `['inventory']`,`['needs',id]` |
| `POST /api/quest/accept` (acceptQuest) | QuestPanel | questId,characterId | {quests} | setQuests + 文案 | 显示 error | `['quests',charId]` |
| `POST /api/quest/complete` (completeQuest) | QuestPanel | questId,characterId | {rewardGold,gold,inventory,quests} | setQuests + 奖励文案 | 显示 error | `['quests']`,`['inventory']`,`['needs']` |
| `POST /api/attack` (attack) | CombatPanel | attackerId,targetId | {damage,targetHpBefore/After,defeated} | setHp + 文案 + emit needs_refresh | 显示 code(cross_map/out_of_range/…) | `['needs',targetId]` |
| `POST /api/player-dialogue` (playerDialogue) | （F 互动入口，DialoguePanel 流程） | initiatorId,targetId | 对话结果 | 累积 dialogue 事件 | — | `['events']` |
| god: godBroadcast/godWhisper | GodPanel | … | ok | flash | — | `['events']` |
| sandbox: sandboxChatStart/Send/Get/Close | SandboxChatPanel | … | 会话 | setState | — | — |
| sim: simulateTick/simulateDay/setDevTickDurationMinutes/resetWorld | TopBar、dev | — | gameTime/eventCount | reload/状态 | — | 多项 |
| worlds: createWorld/cancelCreateWorld/switchWorld/deleteWorld | CreateWorldPage、TopBar、TimelineManagerModal | … | job/ok | SSE 进度 / reload | — | `['worlds']` |
| timelines: createNewTimeline/loadTimeline/deleteTimeline*/switchTimeline | App、TopBar、TimelineManagerModal | — | ok | window.reload | alert/catch | `['timelines']` |

## 关键观察（影响重做）
1. **React Query 几乎未用**：QueryClient 已配置但业务全走 `useState+apiClient`，导致 `getCharacters`/`getNeeds` 多处重复请求、无共享缓存、刷新靠手动 `refresh()` 与 `window.location.reload()`。
2. **乐观更新风险**：ShopPanel/CombatPanel/QuestPanel 在命令成功后用返回值 setState；但金币/血量等"权威值"必须以服务端返回为准（**禁止前端先扣再校准**，见风险 #13）。
3. **hp 双源**：NeedsHud(2s 轮询) 与 CombatPanel(攻击后) 都写 hp 显示；AI 反击也改服务端 hp（风险 #14）。统一为单一 `['needs',id]` query + invalidate。
4. **多处 `window.location.reload()`**（新时间线、切世界）—— 重做应尽量用 query invalidation 替代整页重载。
