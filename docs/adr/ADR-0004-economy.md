# ADR-0004：经济系统的状态与持久化模式

- 状态：Accepted
- 日期：2026-06-26
- 关联：spec/004-phase-3-economy.md，WX-ECON-REQ-001~008，WX-SEC-REQ-001

## 背景

Phase 3 给 WorldX 加"钱包 + 每角色物品库 + 购物"。需决定经济权威状态如何建模与持久化，
既要守住红线（LLM 不直接改状态、离线可验证、不破坏既有能力），又要与现有架构一致、改动最小。

## 决策

采用**「权威状态落库 + 审计事件 + NPC 记忆」混合模式**：
- 新增 3 张 SQLite 表（`character_wallets` / `inventory_items` / `vendor_stock`）存权威值，存于既有 per-timeline 世界 DB。
- 交易经纯函数 `resolveBuy/resolveSell` 校验后，在**单个 better-sqlite3 事务**内改钱包/库存/货存，并向既有 `events` 表追加领域事件（`npc_goods_sold`/`npc_goods_bought`）。
- 交易同时写入卖家记忆（接入既有记忆系统 → 影响后续对话）。
- 商贩起始存量由 generator 确定性产出 `vendors.json`（附加文件），服务端加载时仅在缺省时播种。

## 替代方案

1. **纯事件溯源**（像姊妹项目 openworld 的 `packages/domain`）：一致性强、可回放，但要重写持久化层、
   与 WorldX 现有 `character_states` 直写风格冲突、改动面大、与既有快照机制重叠。**否决**（成本/风险高）。
2. **纯直写、无事件**：最简单，但丢失审计/回放，且与 NPC 记忆、事件流 UI 脱节。**否决**（弱化可观测性）。

## 理由

混合模式与现有 `character_states`（直写）+ `events`（审计）完全同构，改动最小；天然接上记忆系统；
仍严格满足 WX-SEC-REQ-001（所有变化经命令+校验+落库，LLM 永不直接改权威状态）。

## 影响

- 钱包/库存/货存随世界 DB 持久化，重启即恢复运行期值（再播种用 INSERT OR IGNORE 不覆盖）。
- 近邻判定：同图为硬约束；双方都有像素坐标时叠加交互半径，AI NPC 无权威坐标时退化为"同图即可"，
  由客户端把玩家走到摊前体现近邻（后续可在 NPC 位置成为权威后收紧为严格像素半径）。
- `SimEventType` 增加两个经济事件类型；既有事件处理走默认分支，不受影响。
