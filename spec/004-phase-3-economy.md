# 004 — Phase 3：经济系统（钱包 + 每角色物品库 + 购物）

把 WorldX 从"只能看与聊"扩展为"有钱、有物、可交易"：每个角色有钱包(🪙)与独立物品库；
玩家接管角色后可走到 NPC 摊前购买其货物，也可把背包物品卖回。权威状态落库、事件溯源审计、
NPC 把交易写入记忆。决策见 ADR-0004。

**红线：** LLM 永不直接改钱包/库存（只经命令 `resolveBuy/resolveSell` + 校验 + 落库 + 事件，守 `WX-SEC-REQ-001`）；
`vendors.json` 为附加文件，`world.json`/适配器零改动，单图世界仍正常加载；买卖须同图（跨图禁止），双方都有像素坐标时叠加交互半径；
金额/库存非负整数，一笔交易在单事务内原子完成；商贩生成离线确定性、进 CI 逐字节复现；离线 `verify` 全绿。

---

### WX-ECON-REQ-001 钱包与货币模型
**状态：** approved
**描述：** 每角色一条 `gold`（非负整数），世界加载时由 `startGold`（缺省默认）播种；可读、经命令变更、重启从世界 DB 恢复。
**验收：**
- WX-ECON-AC-001：seed 后某角色 `gold` 为配置/默认值；重复 seed 不覆盖已有值；`setGold` 负数截断为 0；重启后金额不变。
**测试映射：** WX-ECON-TEST-001
**证据要求：** 单测报告（economy-store）+ 离线 verify 日志。

### WX-ECON-REQ-002 每角色物品库
**状态：** approved
**描述：** 每角色一个 inventory（物品 `{kind,name,qty}`），有槽位上限（默认 12）；可加/减/查；同名同类合并占一槽。
**验收：**
- WX-ECON-AC-002：加入同名物品累加数量且占 1 槽，不同物各占一槽；移除扣到 0 删条、不足则失败；重启后逐项一致。
**测试映射：** WX-ECON-TEST-002
**证据要求：** 单测报告（economy-store / economy-buy 重启对照）。

### WX-ECON-REQ-003 商贩库存生成（离线确定性）
**状态：** approved
**描述：** generator 由世界 seed + npcId 确定性产出 `config/vendors.json`（按角色 role/name 关键词选职业 → 2–4 货物，价格区间内、数量 2–6，zh/en）。缺职业回退确定性"货郎"库。附加文件，适配器零改动。
**验收：**
- WX-ECON-AC-003：同输入两次 `buildVendors` 逐字段一致；每货 `unitPrice≥1`、`qty∈[2,6]`、货物数 `∈[2,4]`；职业按关键词匹配、无匹配回退货郎；zh 世界用中文货名（不与英文混排）。
**测试映射：** WX-ECON-TEST-003
**证据要求：** 单测报告（vendor-generate）。

### WX-ECON-REQ-004 服务端经济加载 + 查询端点
**状态：** approved
**描述：** 世界加载时播种钱包 + 商贩存量（仅当缺省 → 重启恢复运行期值）；`GET /api/vendor/:npcId?buyerId=` 返回 {occupation, goods[], buyerGold}；`GET /api/inventory/:characterId` 返回 {gold, slots, items[]}。
**验收：**
- WX-ECON-AC-004：已有 `vendors.json` 的世界，某 NPC 返回货物≥1、未知/无商铺 NPC → 404；买家钱包随 `buyerId` 返回。
**测试映射：** WX-ECON-TEST-004
**证据要求：** 单测报告（economy-buy 中 vendor/inventory 查询）。

### WX-ECON-REQ-005 购买命令（核心）
**状态：** approved
**描述：** 纯函数 `resolveBuy` 校验（同图 + 近邻 + 货存 + 金额 + 槽位，固定校验顺序、失败零变化）；`POST /api/buy { buyerId, npcId, goodId, qty }`：仅被控买家可买，成功则**单事务**改买家 `gold−`、卖家 `gold+`、货存 `qty−`、买家库存 `+物品`，追加 `npc_goods_sold` 事件 + 给卖家写一条 `trade` 记忆。
**验收：**
- WX-ECON-AC-005：合法购买 → 买家金币 −总价、卖家金币 +总价、货存 −数量、买家库存 +1、事件落库、卖家记忆 +1；非法（未被控/跨图/缺货/钱不够/满包）→ 对应 4xx 且四处状态零变化。
**测试映射：** WX-ECON-TEST-005
**证据要求：** 单测报告（economy-rules + economy-buy）+ 重启前后对照。

### WX-ECON-REQ-006 客户端商店/背包 UI
**状态：** approved
**描述：** 接管某角色后点击有商铺的 NPC → 商店面板（职业 + 货物 + 价(🪙) + 余量 + 购买按钮，钱不够/无货禁用）；显示买家钱包(🪙)与背包，可向该 NPC 出售；购买/出售后即时刷新。语言随世界 contentLanguage 统一（中文世界全中文，不中英混排）。
**验收：**
- WX-ECON-AC-006：Playwright 下接管买家 → 打开摊主商铺 → 买一件 → 钱包数字减少、该货余量减一、背包多一件（出现卖出按钮）。
**测试映射：** WX-ECON-TEST-006
**证据要求：** Playwright 截图（购买前/后），env 门控。

### WX-ECON-REQ-007 持久化 / 重启恢复
**状态：** approved
**描述：** 钱包/库存/商贩存量经交易后写入世界 DB；重启（关库重开同一文件）后三者保持运行期值（再播种不覆盖）。
**验收：**
- WX-ECON-AC-007：一笔购买后关库重开 + 重建运行时，买家金币、买家库存、卖家货存与重启前逐字段一致。
**测试映射：** WX-ECON-TEST-007
**证据要求：** 单测报告（economy-buy 重启用例）。

### WX-ECON-REQ-008 出售（镜像购买）
**状态：** approved
**描述：** 纯函数 `resolveSell`；`POST /api/sell { sellerId, npcId, itemName, itemKind, qty }`：仅被控玩家可卖，把库内物品卖给在场 NPC（NPC 付钱、收物，固定买回价），追加 `npc_goods_bought` 事件。
**验收：**
- WX-ECON-AC-008：合法出售 → 玩家库存 −数量、玩家金币 +总价、NPC 金币 −总价；持有不足/跨图 → 对应 4xx 且状态不变。
**测试映射：** WX-ECON-TEST-008
**证据要求：** 单测报告（economy-rules resolveSell）。

---

## 变更记录
- 2026-06-26：新增 Phase 3 经济系统（WX-ECON-REQ-001~008），对应 TASK-P3-001~006。实现于
  `server/src/store/{db,economy-store}.ts`、`server/src/core/economy.ts`、`server/src/services/economy-seed.ts`、
  `server/src/api/routes/economy.ts`、`generators/economy/src/{occupations,vendor-generator}.mjs`、
  `client/src/ui/panels/ShopPanel.tsx`（+ api 类型/客户端、App 挂载、WorldScene 选中钩子）。
