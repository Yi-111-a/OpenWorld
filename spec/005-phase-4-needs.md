# 005 — Phase 4：玩家数值与需求（生命值 + 体力）

让 Phase 3 买来的东西有用：**每个角色**有两条数值——**生命值 ❤️**（不自动衰减，药恢复）和**体力 ⚡**
（随游戏时间自动衰减，食物/酒恢复）。被控角色显示状态条、可消耗背包物品恢复；**体力=0 → 跑不动**。
AI 角色同样有需求并会随时间变累（可在面板查看），但本期 AI 还不会自主觅食/购买（留 Phase 5）。决策见 ADR-0005。

**红线：** LLM 永不直接改数值（只经命令 `use-item` + 校验 + 落库 + 事件，守 `WX-SEC-REQ-001`）；
体力衰减**确定性**（按 game tick 惰性结算，不挂钟、不未播种随机）进 CI；数值钳到 0–100；扣物品 + 改数值单事务原子；
只让玩家"用物品"，AI 仅持有数值不自主行动；不破坏 Phase 0–3；离线 `verify` 全绿；UI 随世界语言。

---

### WX-NEED-REQ-001 数值模型 + 体力自动衰减 + 持久化
**状态：** approved
**描述：** 每角色一行 `character_needs(hp, stamina, updated_tick)`，世界加载播种为满（100/100）；生命值不自动衰减，体力约**每游戏日 −20%**（按该世界一天的 tick 数 `getTicksPerScene()` 均摊到每 tick，`staminaDecayPerTick`）**惰性结算**（读时按 `当前绝对tick − updated_tick` 计算）；落库、重启从世界 DB 恢复（缺省播种不覆盖）。
**验收：**
- WX-NEED-AC-001：一天的 tick 全走完 → 体力 −20（下限 0）、生命不变、时间逆行不增；`staminaDecayPerTick(ticksPerDay)=20/ticksPerDay` 随世界天长缩放；缺省播种不覆盖已有；关库重开后某角色 hp/stamina 与重启前一致。
**测试映射：** WX-NEED-TEST-001
**证据要求：** 单测（needs-rules / needs-store / use-item 重启用例）。

### WX-NEED-REQ-002 物品→效果 + 使用/查询端点
**状态：** approved
**描述：** 确定性物品→效果表（药→生命 +25；酒→体力 +10；食物→体力 +20；其它 consumable→体力 +15；工具/珍玩不可用）。`GET /api/needs/:characterId` 返回结算后的 {hp, stamina, max}；`POST /api/use-item { characterId, itemName, itemKind }`：仅被控者，校验持有 → 扣 1 件 → 按表恢复并钳 0–100 → 落库 + `item_used` 事件。
**验收：**
- WX-NEED-AC-002：吃食物 → 体力升、扣物品、记事件；服药 → 生命升；不可用物品/未持有/未被控 → 对应 4xx 且数值与物品不变。
**测试映射：** WX-NEED-TEST-002
**证据要求：** 单测（use-item）。

### WX-NEED-REQ-003 软惩罚：体力 0 → 跑不动
**状态：** approved
**描述：** 体力 ≤ 0 时禁用双击加速跑；补到 >0 即恢复。纯函数 `gateSprintByStamina` 决定，客户端 `PlayerController` 据被控角色实时体力 gate。
**验收：**
- WX-NEED-AC-003：`gateSprintByStamina(state, 0)` 强制退出加速（sprinting=false）；`stamina>0` 原样返回（同引用）。
**测试映射：** WX-NEED-TEST-003
**证据要求：** 单测（needs-rules gate）+ 客户端接线。

### WX-NEED-REQ-004 数值 HUD + 背包「用」按钮
**状态：** approved
**描述：** 被控角色屏上两条状态条（❤️ 生命 / ⚡ 体力，轮询刷新并把体力广播给 `PlayerController`）；背包内可食用物品（consumable）加「用」按钮，用完即时刷新条与背包。语言随世界 contentLanguage。
**验收：**
- WX-NEED-AC-004：Playwright 下接管角色 → 出现 ❤️/⚡ 两条；向食肆买一件吃食 → 背包出现「用」→ 点用 → 状态提示「用了…」、物品被消耗。
**测试映射：** WX-NEED-TEST-004
**证据要求：** Playwright 截图（用前/用后），env 门控。

---

## 变更记录
- 2026-06-26：新增 Phase 4 玩家数值与需求（WX-NEED-REQ-001~004），对应 TASK-P4-001~004。实现于
  `server/src/core/needs.ts`、`server/src/store/needs-store.ts`、`server/src/api/routes/needs.ts`、
  `server/src/services/economy-seed.ts`（并播种需求）、`client/src/systems/player-movement.ts`（gateSprintByStamina）、
  `client/src/systems/PlayerController.ts`、`client/src/ui/panels/NeedsHud.tsx`、`client/src/ui/panels/ShopPanel.tsx`（用按钮）。
