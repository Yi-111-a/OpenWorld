# Spec 019 — 「活小镇」第二步（一部分）：互动密度——汇聚窗口作息 + 世界多锚点

状态：approved（2026-07-03，实现中）
关联：docs/living-town-plan.md（§5 第二步「高强度互动」/ 遗留问题「每图只 1 个 mainAreaPoint→落点趋同」）、
spec/016（Phase 16 作息计划层，本 spec 直接扩展其 `planning/` 模块与 `world-resolver.ts`）、
spec/014（free-agent brain，`decision/aitown-constants.ts` + `conversation/fsm.ts` 的对话门常量与 FSM）、
ADR-0014。

背景：第一步（spec/016）已交付作息计划层，但 `output/worlds/structure-play` 每张图（`cell_0_0` /
`cell_0_1` / `cell_1_0` / `cell_1_1`）的 `mainAreaPoints` 只有 1 个点（多为 `(512,512)`），
`world-resolver.ts` 的 `KIND_ZONE_PREF` 按几何 zone（东/南/西/北/中）分流不同 `PlaceKind`，但
`computeMainAreaZones()`（`world-manager.ts`）在点数 `< MIN_POINTS_FOR_ZONES(5)` 时把所有点统一判为
`"中"`——单点世界下，不同 `PlaceKind` 事实上全部解析到同一个点，NPC 表面「趋同」但并非语义化的汇聚
（只是退化）。本 spec 目标：(a) 给每张图补 2–4 个**语义命名**的锚点（酒吧/市场/街口/码头/船坞等，按图的
角色与叙事命名，中文），(b) 让作息模板在「汇聚时段」（如晚间多数职业→酒吧、上午/中午→市场类锚点）
真正引导同图 NPC 走向同一个命名锚点，制造观测得到的「聚集」，(c) 6 人小世界的对话门参数按方案定档，
并为未来的关系系统预留一个不实现、默认零影响的接受率修饰钩子。

## 红线（沿用 spec/016 全部红线，另加本 spec 专属）

- **门控关字节不变**：`WX_AGENT_BRAIN !== "1"` 时本 spec 新增/改动代码不产生任何可观测差异
  （`world-resolver.ts`/`templates.ts` 的改动只在门控开的 `stepAiBrain` 路径被调用；world.json 新增的
  `mainAreaPoints` 是纯数据，门控关时任何既有代码路径都不因新增点而改变行为——现有单点解析测试须保持通过
  或按"模板变化导致的断言更新"在追踪记录中说明）。
- **确定性可复现**：锚点选择、汇聚窗口模板、`acceptModifier` 钩子的默认值路径全部 seeded / 纯函数，
  无挂钟、无未播种随机。
- **匹配不到语义名的回落**：`world-resolver.ts` 新增的按名匹配是**新增**能力，匹配不到语义关键词时
  必须回落现有的 zone/pickPoint 逻辑（不抛、不产生 null 退化）。
- **世界数据改动可回滚**：每个被修改的 `output/worlds/structure-play` 文件在改动前复制一份 `.bak`
  同目录留存；本 spec 的验收先在**拷贝世界**上跑通，确认无误后才把改动应用回原世界（原世界仅在验证通过
  后落地，过程记入任务汇报）。
- **不改禁区文件**：`server/src/index.ts`、`server/src/simulation/dialogue-generator.ts`、
  `server/src/simulation/simulation-engine.ts`、关系/传播（relationship/diffusion，并行代理在建）、
  LLM provider 层、`harness/requirement-traceability.json`（本 spec 只声明待加条目，不直接编辑该文件）。
- **对话门钩子零实现**：`acceptModifier` 只是签名 + 默认不接入任何非零修饰（默认返回 0 / 不调用），
  关系系统的具体实现由另一并行代理接线；本 spec 不得抢先实现好感/熟识数值。

## Requirements

### WX-PLAN-REQ-011 — 世界多锚点（语义命名 + 逐点可走性校验）

`output/worlds/structure-play` 的四张图（`cell_0_0`/`cell_0_1`/`cell_1_0`/`cell_1_1`）各自的
`config/world.json`（以及物化后的 `config/scene.json` 若含冗余副本）里，每图 `maps[].mainAreaPoints`
从 1 个点扩充为 2–4 个语义命名点（中文 `name`；`id` 沿用 `point_N` 前缀，`N` 从既有 `point_0` 续编，
不改现有 `point_0` 的 `id`/坐标，保持向后兼容）。命名按该图的叙事与常驻 NPC 角色确定：

| 图 | 常驻 NPC（角色） | 新增/沿用锚点（`name`） |
|---|---|---|
| `cell_0_0`（霓虹十字街区） | 老周（酒吧老板）、小蕾（改装技师） | `point_0`=酒吧（沿用既有坐标）、`point_1`=市场、`point_2`=街口 |
| `cell_0_1`（夜市街区） | 苏姐（夜市摊主） | `point_0`=夜市（沿用既有坐标）、`point_1`=街口、`point_2`=茶室 |
| `cell_1_0`（运河码头） | 陈叔（码头调度）、阿海（驳船船工） | `point_0`=码头（沿用既有坐标）、`point_1`=市场、`point_2`=桥头 |
| `cell_1_1`（船坞区） | 铁锤（船坞工头） | `point_0`=船坞（沿用既有坐标）、`point_1`=市场、`point_2`=桥头 |

每个新增点的像素坐标须满足（记入本表，供审计）：
1. 落在该图 `05-walkable-grid.json` 的可走格（`grid[gy][gx]===0`，`gx=floor(x/tileSize)`，
   `gy=floor(y/tileSize)`），
2. 与该图既有 `point_0`（NPC 出生点所在的可走连通分量）属于**同一 flood-fill 连通分量**（BFS/DFS
   4-邻域，验证脚本记入证据/任务汇报，不提交脚本到仓库主路径外——可放 scratchpad），
3. 与 `point_0` 的欧氏距离 ≥ 200px（避免退化为同一点的重复标注）。

**WX-PLAN-AC-011（量化）**：
1. 四张图的 `mainAreaPoints` 长度均 ∈ [2,4]；每点 `name` 为非空中文语义词，`id` 唯一。
2. 每个新增点坐标满足上表三条校验（可走 + 同连通分量 + 距 `point_0` ≥200px）——由验证脚本核实并将
   坐标/校验结果记入任务汇报（本 spec 不要求校验脚本进 CI，因为世界数据是静态 fixture，改动后校验即可
   丢弃脚本；若未来复用可放 `generators/` 或 `scripts/`，本次改动不强制）。
3. 既有 `point_0` 的 `id`/`x`/`y` 不变（向后兼容：任何仍按旧单点假设读点的代码零回归）。
4. 应用前对每个被改的 `world.json`（及物化副本，若存在）在同目录生成 `.bak`；任务汇报列出 `.bak` 清单。

### WX-PLAN-REQ-012 — 按语义名解析地点（`world-resolver.ts` 扩展，回落安全）

`server/src/agent-brain/planning/world-resolver.ts` 的 `makePlaceResolver` 新增「按语义关键词匹配
`mainAreaPoint.name`」的解析路径，优先于现有 zone 分流：

- 新增 `PlaceKind → 关键词表`（如 `work`→["酒吧","市场","码头","船坞"]（酒保/摊主/调度/工头类角色的
  `work` 段通常已用 `anchorPointId` 命中出生点，语义名匹配主要服务 `market`/`public`/`eatery`）、
  `market`→["市场","夜市"]、`public`→["酒吧","茶室","桥头"]、`eatery`→["夜市","茶室","市场"]。
  `public` 关键词表**刻意不含**"街口"：下午闲逛块本就用 `public` 做氛围性游走，REQ-013 的晚间汇聚也
  用 `public` 但意图明确是"去酒吧"这一具体去处——若把"街口"也纳入 `public` 候选池，命中集合变成
  2 个点，seeded 选择会把 NPC 五五分流到"酒吧"与"街口"两处，破坏汇聚（已被
  `test/plan-convergence.test.ts` 的构造用例捕获并驱动了这一收窄决策）。"街口"本身仍是合法的点，
  只是不进入任何关键词池，只能经 zone 兜底路径到达。
- 解析顺序：① `kind==="work"` 且有 `anchorPointId` → 原逻辑不变（工作点用出生锚点）；② 否则在
  `world.getMainAreaPoints()` 中按关键词表对 `point.name` 做子串匹配，命中 ≥1 个 → seeded 从命中集合
  选一个（`hash(kind|npcSeed) % 命中数`，与现有 `pickPoint` 手法一致）；③ 无命中 → 回落现有 zone 分流
  逻辑（`resolveWithGraph` 原路径，零改动）。
- `WorldFacade` 接口的 `getMainAreaPoints()` 返回类型需要携带 `name`（当前只声明 `{id,x,y}`，运行时对象
  实际已含 `name`——放宽声明类型为可选 `name?: string` 即可，不改变任何现有调用方行为，因为多出的字段
  未曾被读取过）。

**WX-PLAN-AC-012（量化）**：
1. 语义匹配优先：注入一个 3 点世界（"酒吧"/"市场"/"街口"），`resolve("market", seed)` 恒命中 `"市场"`
   点（不落到其余两点），任意 seed 下 100% 命中语义名（因为候选集只有 1 个匹配）。
2. 命中集合 >1 时 seeded 稳定选择：注入 2 个同时含"市场"关键词的点，同 `(kind,npcSeed,seed)` 两次调用
   结果一致（`toEqual`）；不同 `npcSeed` 可能选到不同点（分流验证，断言至少有一组不同 npcSeed 产生不同
   pointId，避免退化为恒选第一个）。
3. 无命中回落：世界只有语义名与关键词表完全不重叠的点（如 "仓库"）时，`resolve()` 结果与关闭语义匹配前
   的旧 `resolveWithGraph` 逻辑输出一致（现有 zone 分流路径不受影响，用相同输入对比新旧函数直接断言
   `toEqual`）。
4. `work` + `anchorPointId` 命中：不受语义匹配影响，行为与 spec/016 既有断言完全一致（复用/扩展
   `test/plan-daily.test.ts` 或新增 `test/plan-resolver.test.ts` 覆盖，不删旧断言）。
5. 非抛出：关键词表为空/`name` 字段缺失（旧 fixture 无 `name`，仅 `id`）时不抛、按 ③ 回落。

### WX-PLAN-REQ-013 — 汇聚窗口模板（多数职业同图同时段共享锚点）

`server/src/agent-brain/planning/templates.ts` 的路由表调整（不改数据结构，只改每段的
`placeKind`/`plan`/`wander` 取值，五段结构、`PERIODS` 顺序、`roleBucket` 分类不变）：

1. **evening 段汇聚**（本图内，不做跨图旅行——见"不做"清单）：`bartender` 已经在 `work`（酒吧）；
   其余四类（`vendor`/`foreman`/`mechanic`/`boatman`）与 `generic` 的 evening 段目标地点类型改为
   `placeKind:"public"`（即语义解析优先命中"酒吧"——因为 REQ-012 的 `public` 关键词表含"酒吧"作为晚间
   聚会去处的语义扩展；若该图没有"酒吧"命名点，回落原 zone 逻辑，不强求跨图）。
   `vendor`（本身 evening 段是"出夜市摆摊"、`activityTag:"open_shop"`，是其职业核心行为）**保留不变**——
   摊主自己的营业时段不应被汇聚模板覆盖掉职业身份；其余四类改為"傍晚去酒吧喝一杯"式 `plan` 文案、
   `activityTag:"socialize"`。
2. **morning/midday 段汇聚**：`bartender`（morning="采买酒水"）与 `foreman`/`mechanic`/`boatman`/
   `generic` 的 morning 或 midday 段中至少一段的 `placeKind` 改为 `"market"`（语义解析命中"市场"/
   "夜市"），`plan` 文案改为体现"上市场/街面"的采买/闲逛类描述；`vendor` 自身 morning/midday 本就是
   `market`（无需改，天然汇聚）。
3. 每类路由表改动后仍需满足 spec/016 WX-PLAN-AC-001 的结构性断言（五段、周期顺序、≥1 wander 段、纯
   函数可复现）——不修改这些断言，只允许其识别的 `placeKind`/`activityTag`/`plan` 内容随本次改动更新
   （AC-001.3 的原断言"酒保 evening/night 为 work/open_shop"保持不变，未受影响；若有测试对具体
   `placeKind`/`plan` 文案做字面断言且与本次改动冲突，允许更新该断言但须在任务汇报中列出并说明理由）。

**WX-PLAN-AC-013（量化）**：
1. 对 `cell_0_0`（老周+小蕾，一酒吧一技师）跑 2 游戏日：老周 evening/night 段解析地点 = "酒吧"锚点，
   小蕾 evening 段（原 mechanic 路由为"收拾工具、和熟人聊技术"public 段）解析地点也 = "酒吧"锚点
   （语义解析命中）——即同图两 NPC 在同一晚间时段解析到同一锚点半径内（WANDER_RADIUS_PX=48 内，若
   evening 为非 wander 固定段则坐标恒等）。
2. 对同图 NPC 的 morning/midday 段，至少一段两者解析到同一"市场"类锚点（同上验证手法）。
3. 门控关：不产生任何行为差异（该 Req 只改模板函数返回值，未接线到任何门控外路径）。
4. 回归：spec/016 既有 `plan-template.test.ts`/`plan-daily.test.ts`/`plan-multimap.test.ts`/
   `plan-sim.test.ts` 除本 spec 明确允许更新的断言外，其余全部保持通过。

### WX-PLAN-REQ-014 — 对话门 6 人档常量 + 关系修饰钩子（签名，不接实现）

`server/src/agent-brain/decision/aitown-constants.ts`（常量）与
`server/src/agent-brain/conversation/fsm.ts`（FSM 用常量，两处当前值一致但物理重复定义）：

1. **确认/调整 6 人小世界档**：
   - 同对冷却（`PLAYER_CONVERSATION_COOLDOWN`）：现值 60000ms（60 秒真实时间）。按 tick=15 游戏分钟、
     真实推进速度换算，方案要求"同对冷却≈2 游戏小时"。本 Req **新增**一个独立常量
     `PAIR_DIALOGUE_COOLDOWN_GAME_TICKS = 8`（2 游戏小时 ÷ 15 分钟/tick = 8 tick）供**未来**
     game-time 版冷却使用；不替换现有 `PLAYER_CONVERSATION_COOLDOWN`（该常量是 AI Town 移植值，語义是
     "真实时间冷却"，替换涉及 fsm/lifecycle 的调用点在 `conversation/` 内、允许改，但会牵动
     `brain-conversation.test.ts` 等既有断言——本次只新增常量+文档化换算，不切换 lifecycle 的冷却口径，
     避免超出"最小相关范围"；实际切换口径留给关系系统落地时一并做，本 spec 记录该决策于任务汇报）。
   - 基础接受率（`INVITE_ACCEPT_PROBABILITY`）：确认现值 0.8 = 方案值，不变。
   - 全镇并发会话上限：确认现状——`stepAiBrain`（`server/src/agent-brain/step.ts`，允许修改）当前用单一
     `maxBrainActionsPerTick`（默认 8）作为全局动作预算，**没有专门的"并发对话数"计数**。新增
     `MAX_CONCURRENT_BRAIN_CONVERSATIONS = 2`（6 人小世界档）常量（放
     `decision/aitown-constants.ts`），并在 `step.ts` 的 `stepAiBrain` 循环中用一个"本 tick 已发起的
     `start_conversation` 计数"强制上限——超限时该 NPC 本 tick 的 `start_conversation` 意图降级为
     `idle`（不消耗对话，不影响其 `move_to`/plan-follow 路径）。
   - 单场 ≤8 句：确认现值 `MAX_CONVERSATION_MESSAGES=8`，不变。
   - 冷场超时强制散场：确认现有 `INVITE_TIMEOUT=60000` 语义覆盖（invite 60 秒未接受则视为拒绝，
     `fsm.ts` 的 `walkingOver` 状态在本项目当前实现中同 tick 内直接以 `distanceAfterWalk` 判定
     （见 `lifecycle.ts` 的 `runAutonomousConversation`），未显式建模"等待中超时"这一独立中间态；
     本 Req **不新增**超时状态机（超出最小相关范围），只在注释中记录现状供关系系统落地时参考。
2. **接受概率修饰钩子（签名，不接实现）**：`aitown-constants.ts` 或 `decision/types.ts` 新增可选类型：
   ```ts
   /** 关系系统预留钩子：返回值加到基础接受率上（未来实现，本 spec 不提供任何非零实现）。 */
   export type AcceptModifierFn = (a: string, b: string) => number;
   ```
   `DecisionInput`（`decision/types.ts`）新增可选字段 `acceptModifier?: AcceptModifierFn`；
   `fallback.ts` 的 `deterministicDecision` 在计算 `rand() < INVITE_ACCEPT_PROBABILITY` 处改为
   `rand() < INVITE_ACCEPT_PROBABILITY + (input.acceptModifier?.(input.selfId, candidate.characterId) ?? 0)`
   （**默认未注入时钩子为 `undefined` → `?? 0` → 行为与现在逐字节相同**）。`lifecycle.ts` /
   `runAutonomousConversation` 的 `acceptRoll` 输入侧同样只新增可选参数，不接任何实现。

**WX-PLAN-AC-014（量化）**：
1. 常量值：`INVITE_ACCEPT_PROBABILITY===0.8`、`MAX_CONVERSATION_MESSAGES===8`、
   `PAIR_DIALOGUE_COOLDOWN_GAME_TICKS===8`、`MAX_CONCURRENT_BRAIN_CONVERSATIONS===2`（新增常量的存在性
   + 精确值断言）。
2. 并发上限生效：构造 6 NPC 同图 fixture，注入 mock `decideDeps`/deterministic 输入使多个 NPC 同 tick
   都产出 `start_conversation`，跑 `stepAiBrain` 一次 → 本 tick 实际 `dispatchIntent` 成功打开的
   `start_conversation` 数 ≤ `MAX_CONCURRENT_BRAIN_CONVERSATIONS`（2）；超限的 NPC 不抛错、正常继续
   （不消耗预算浪费，仍可能在后续 tick 重试）。
3. 钩子默认零影响：不注入 `acceptModifier` 时，`deterministicDecision` 在给定 `(input, seed)` 下的输出
   与本 spec实现前逐字节相同（回归 `brain-decision.test.ts` 全部现有用例）。
4. 钩子生效可验证（供未来关系系统接线）：注入 `acceptModifier: () => 1` 的测试用例 →
   原本因 `rand() >= 0.8` 而拒绝的 case 变为接受（构造一个已知 seed 下 `rand()∈[0.8,1)` 的具体反例，
   断言修饰后 `kind==="start_conversation"`）。

## 明确不做（本 spec 范围外，留给并行代理 / 后续 Req）

- 关系数值（好感/熟识）、`relationship-store`、`acceptModifier` 的任何非零实现——由关系系统并行代理接线。
- 跨图旅行汇聚（晚间跨图去同一酒吧）——docs/living-town-plan.md 已标注为"后续项，不做跨图"。
- 冷场超时的独立中间态建模、`PLAYER_CONVERSATION_COOLDOWN` 从真实时间口径切换为游戏时间口径。
- 八卦/传播、复读检测——spec/016 之后的第二步其余交付物，不在本 spec。

## 验收与证据

- 新测试：`test/plan-resolver.test.ts`（REQ-012 语义解析 + 回落）、扩展 `test/plan-template.test.ts`
  或新增 `test/plan-convergence.test.ts`（REQ-013 汇聚窗口）、扩展 `test/brain-decision.test.ts` 或新增
  `test/brain-dialogue-gate.test.ts`（REQ-014 常量 + 并发上限 + 钩子默认/生效）。
- 世界数据校验：临时脚本（scratchpad，不入库）核实 REQ-011 的锚点坐标；结果摘录进任务汇报。
- 自验：临时端口 + `structure-play` 拷贝跑 `WX_AGENT_BRAIN=1 WX_OFFLINE=1` skip-to-morning ×2，
  `/api/characters` 位置分布与对话事件计数摘录进任务汇报。
- 全量门禁：`npm run verify` 离线全绿；`npm test` 全绿（除本 spec 明确列出的、有理由的断言更新外零回归）。

## 待加追踪矩阵条目（`harness/requirement-traceability.json`，本 spec 不直接编辑，汇报待加）

`WX-PLAN-REQ-011..014`，各 `status="implemented"`，`acceptanceCriteria=["WX-PLAN-AC-0NN"]`，
`tasks=["TASK-P17-DENSITY-0NN"]`（占位任务号，最终任务编号由维护追踪矩阵的人确认后填入），
`tests` 指向本文件"验收与证据"列出的新增测试文件。
