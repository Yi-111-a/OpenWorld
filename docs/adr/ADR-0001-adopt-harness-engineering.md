# ADR-0001 — 在 WorldX fork 采用 Harness 工程 + 离线门禁 + 红线

- 状态：Accepted
- 相关：Phase 0；spec/001；PHASES.md。
- 触发：用户决定基于 WorldX 改造（加自由移动 + 多地图），并要求用 Harness 工程（思路参考 openworld）来做。

## 背景
WorldX 上游是产品化原型：可"一句话造世界 + 精美出图 + tick 模拟 + 上帝观察"，但**几乎没有自动化测试、无规格/证据纪律**，且所有功能依赖真实 LLM/图像 key 才能跑。直接在其上加大型功能（玩家控制、多图）风险高、易回归。

## 决策
1. 引入 Harness 纪律：`spec/`(Requirement ID `WX-<模块>-REQ-<三位>`) + `tasks/` + `docs/adr/` + `harness/`(traceability+status) + `evidence/` + `npm run verify` 门禁，逐 Task 推进（DoD 见 CLAUDE.md）。
2. **离线可验证**：为 4 个模型角色提供 deterministic/mock 替身（`WX_OFFLINE=1` 或缺 key 时启用），让测试与 `verify` 在无 key/无外网下全绿；真实模型路径 env 门控、可降级、不进 CI、不泄漏 key。
3. **红线 `WX-SEC-REQ-001`**：LLM 输出只作意图/候选，权威状态变化必须经服务端动作 + 校验 + 持久化；玩家输入同样经校验路径落库。
4. **先锁基线**：Phase 0 用证据固定现有行为，后续 Phase 不得无意改变离线基线。

## 备选（否决）
- **不引入测试/纪律，直接加功能**：上游已证明"无测试 + 强依赖真实 API"难以安全演进，回归不可控。否决。
- **从零重写而非 fork**：丢掉 WorldX 的出图/模拟/前端资产，违背用户"基于 WorldX 改"的诉求。否决。
- **沿用 openworld 的 node:sqlite/纯领域层**：WorldX 已用 better-sqlite3 + tick 模型，强行替换成本高；改为"借鉴纪律、适配其栈"。

## 红线
见 CLAUDE.md §5：LLM 不直接改权威状态；离线 verify 全绿；不破坏既有能力；多图向后兼容；不提交密钥/绝对路径；保留 upstream LICENSE 与复用资源署名。

## 后果
- 正面：可安全、可验证地演进；每步有证据；CI 不依赖付费 API。
- 代价：需补测试栈与替身（一次性投入）；真实出图/真实 LLM 路径不进 CI（与 openworld 一致的取舍）。
