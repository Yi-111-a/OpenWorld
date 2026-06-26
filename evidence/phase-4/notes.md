# Phase 4 — 玩家数值与需求证据（生命值 + 体力）

- cwd：`WorldX`（worktree `practical-herschel-4d62ce`，分支 `phase-4-needs`）
- node：`v24.14.1`　playwright：`1.61.1`
- 全程离线（`WX_OFFLINE=1`），无真实 LLM/图像 key、无外网。

## 实现（对应 spec/005 WX-NEED-REQ-001~004）

- **数据/持久层**：`server/src/store/db.ts`（新增 `character_needs` 表）+ `server/src/store/needs-store.ts`（缺省播种不覆盖、读写）。
- **纯领域规则**：`server/src/core/needs.ts` —— `settleNeeds`（体力按 game tick 惰性衰减，每 tick −2，生命不衰减）、`resolveItemEffect`（药→生命+25 / 酒→体力+10 / 食物→体力+20 / 其它 consumable→体力+15 / 工具珍玩不可用）、`applyEffect`（钳 0–100）。
- **服务端**：`api/routes/needs.ts`：`GET /api/needs/:id`（结算后返回）、`POST /api/use-item`（仅被控者；扣物品+改数值单事务 + `item_used` 事件）；`economy-seed` 世界加载顺带播种满值（**人人有需求**，缺省不覆盖→重启恢复）。
- **客户端**：`systems/player-movement.ts` 的 `gateSprintByStamina`（体力≤0→退出加速跑）；`PlayerController` 据被控体力 gate；`ui/panels/NeedsHud.tsx`（❤️/⚡ 两条，轮询并广播体力）；`ShopPanel` 背包「用」按钮。

## 离线门禁 `npm run verify`（全绿）

```
structure        : OK（9 项，含 tasks/phase-4.yaml）
trace-links      : OK（含负向自检；WX-NEED-REQ-001~004 verified 均有 tests+evidence）
typecheck-server : OK
typecheck-client : OK
tests (vitest)   : Test Files 27 passed / Tests 153 passed（含新增 21 需求单测）
overall          : OK (exit 0)
```

新增单测（21 例，离线确定性）：
- `test/needs-rules.test.ts` — settleNeeds 衰减/下限/逆行、resolveItemEffect 映射、applyEffect 钳制、gateSprintByStamina 软惩罚。
- `test/needs-store.test.ts` — 缺省播种不覆盖、读写、配合 settleNeeds 的读取时衰减。
- `test/use-item.test.ts` — 吃食物+体力/服药+生命/扣物品/`item_used` 事件；不可用·未持有·未被控 被拒且不变；**关库重开后 hp/stamina 保持（重启恢复）**。

## 浏览器回归（env 门控 `WX_E2E=1`，不进 CI）

世界 = 离线合成 `main_street`+`yamen`（含 vendors.json，食肆 NPC 卖 consumable）。服务端 3111 + 客户端 vite 3202。

- **需求 e2e**（`e2e/needs.spec.ts`）：接管角色 → 出现 ❤️/⚡ 两条 → 向食肆买一件吃食 → 背包出现「用」→ 点用 → 状态「用了…」、物品消耗。
  - **稳定性 3/3**（每跑前以全新世界 DB 复位）：
    ```
    run 1: 1 passed
    run 2: 1 passed
    run 3: 1 passed
    NEEDS STABILITY: 3/3 passed
    ```
  - 截图：`evidence/phase-4/playwright/needs-before-use.png`、`needs-after-use.png`。

## 红线核对

- LLM 永不直接改数值：仅经 `use-item` + 校验 + 单事务落库 + 事件（WX-SEC-REQ-001）。
- 体力衰减确定性（按 game tick 惰性结算，无挂钟/未播种随机）→ 进 CI。
- 数值钳 0–100（表级 CHECK + 规则双重）；扣物品+改数值原子。
- 只让玩家"用物品"，AI 角色仅持有数值、本期不自主行动（留 Phase 5）。
- 不破坏 Phase 0–3：既有 153 测试全绿（132 旧 + 21 新）。
