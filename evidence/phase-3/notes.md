# Phase 3 — 经济系统证据（钱包 + 每角色物品库 + 购物）

- cwd：`WorldX`（worktree `practical-herschel-4d62ce`，分支 `phase-3-economy`）
- node：`v24.14.1`　playwright：`1.61.1`
- 全程离线（`WX_OFFLINE=1`），无真实 LLM/图像 key、无外网。

## 实现（对应 spec/004 WX-ECON-REQ-001~008）

- **数据/持久层**：`server/src/store/db.ts`（新增 `character_wallets`/`inventory_items`/`vendor_stock` 三表）+ `server/src/store/economy-store.ts`（钱包/物品库/货存 CRUD + 缺省播种）。
- **纯领域规则**：`server/src/core/economy.ts` 的 `resolveBuy`/`resolveSell`（同图近邻 + 货存 + 金额 + 槽位，固定校验顺序、失败零变化；零 IO）。
- **生成**：`generators/economy/src/{occupations,vendor-generator}.mjs` 确定性产 `vendors.json`（职业库 zh/en，每 NPC 2–4 货、价格区间、数量 2–6）；并接进 `multi-map-runner`/`compose-worlds` 的世界写出。
- **服务端**：`services/economy-seed.ts`（世界加载播种，缺省不覆盖→重启恢复）；`api/routes/economy.ts`：`GET /api/vendor/:id`、`GET /api/inventory/:id`、`POST /api/buy`（单事务改钱包/货存/库存 + `npc_goods_sold` 事件 + 卖家 `trade` 记忆）、`POST /api/sell`。
- **客户端**：`ui/panels/ShopPanel.tsx`（🪙 钱包 / 货架买 / 背包卖，语言随世界 contentLanguage）+ api 类型/客户端 + App 挂载 + WorldScene `selectCharacter` 钩子。

## 离线门禁 `npm run verify`（全绿）

```
structure        : OK（8 项，含 tasks/phase-3.yaml）
trace-links      : OK（含负向自检；WX-ECON-REQ-001~008 verified 均有 tests+evidence）
typecheck-server : OK
typecheck-client : OK
tests (vitest)   : Test Files 24 passed / Tests 132 passed（含新增 29 经济单测）
overall          : OK (exit 0)
```

新增单测（29 例，离线确定性）：
- `test/economy-rules.test.ts` — resolveBuy/resolveSell 校验顺序/边界/失败零变化。
- `test/economy-store.test.ts` — 钱包缺省播种不覆盖/负数截断、物品同名合并占一槽/移除、货存幂等播种/改量。
- `test/vendor-generate.test.ts` — vendors 生成确定性、价格/数量/货数区间、职业关键词匹配、zh/en 货名不混排。
- `test/economy-buy.test.ts` — 合法购买四处状态一致变化 + 事件落库 + 卖家记忆；钱不够/未被控/未知角色被拒且零变化；**关库重开后钱包/库存/货存逐字段一致（重启恢复）**。

## 浏览器回归（env 门控 `WX_E2E=1`，不进 CI）

世界 = 离线合成 `main_street`+`yamen`（含 `vendors.json`，中文货名）。服务端 `WX_OFFLINE=1 PORT=3111 WORLD_DIR=<world>`；客户端 vite 3202 代理 3111。

- **购物 e2e**（`e2e/shop.spec.ts`）：接管买家 → 打开摊主商铺 → 买一件 → 金币(🪙)减少、该货余量减一、背包多一件（出现卖出按钮）。
  - **稳定性 3/3**（每跑前以全新世界 DB 复位）：
    ```
    run 1: 1 passed
    run 2: 1 passed
    run 3: 1 passed
    SHOP STABILITY: 3/3 passed
    ```
  - 截图：`evidence/phase-3/playwright/shop-before.png`、`shop-after.png`。

## 红线核对

- LLM 永不直接改钱包/库存：所有变化经 `resolveBuy/Sell` + 路由校验 + 单事务落库 + 事件（WX-SEC-REQ-001）。
- `vendors.json` 为附加文件；`world.json`/适配器零改动；单图世界无 vendors.json 即无商铺，行为不变。
- 同图近邻校验（跨图禁止交易）；金额/库存非负整数、CHECK 约束在表级兜底。
- 商贩生成确定性（FNV 播种）→ 同输入逐字节一致，进 CI。
- 不破坏 Phase 0/1/2：既有 132 测试全绿（103 旧 + 29 新）。
