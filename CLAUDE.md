# CLAUDE.md — WorldX Fork 最高优先级开发约束

本文件是 Coding Agent 每次进入本仓库（WorldX fork）时必须遵循的最高优先级约束，优先于一切默认行为。
本仓库是 [YGYOOO/WorldX](https://github.com/YGYOOO/WorldX)（MIT）的 fork，目标是在保留其"一句话生成鲜活 AI 世界 + 精美出图"的前提下，
用 **Harness 工程**（规格→任务→测试→证据→追踪→门禁）加上两项能力：**(1) 自由移动任意角色，(2) 多地图生成与穿行**。
工程纪律思路借鉴姊妹项目 openworld，但适配 WorldX 的技术栈（Phaser3 + React19 客户端 / Express + SQLite 服务端 / tick 模拟 / orchestrator + generators 出图）。

## 0. 工作方式

按任务逐个执行，每次只处理一个明确 Task ID：
读取 Task → 读取关联规格（Requirement ID `WX-<模块>-REQ-<三位>`）→ 确认允许修改路径 → 实现最小变化 →
跑最小相关测试 → 跑模块测试 → 更新追踪矩阵 → 保存证据 → 再进入下一个 Task。

## 1. 规格约束
- 修改代码前先找到对应 Requirement ID（`WX-<模块>-REQ-<三位>`）。没有规格不得实现正式功能。
- 规格缺失 → 先补规格并在变更记录说明，再实现。
- 验收标准必须量化，禁止"基本支持/尽可能/效果良好"等不可验证表达。

## 2. 任务约束
- 每个 Task 含：输入、输出、允许修改目录、禁止目录、验收条件、证据要求。
- 不得跨当前 Phase 开发后续功能；不得顺手重构无关模块；不得改 Task `forbiddenPaths` 下文件。

## 3. 验证约束
- 新功能必须有测试；修 bug 先加复现测试。测试验证**行为**，不只验证"函数被调用"。
- 不得删失败测试 / `.skip` / `.only` / 降断言来制造通过。

## 4. 证据约束
- 每个 Phase 生成证据目录，证据来自真实执行（命令、工作目录、退出码、UTC 时间、git commit、node 版本）。
- UI 功能用 Playwright 自动截图，禁止手工伪造。核心持久化功能要有重启前后对照。
- 证据对应当前 git commit；改代码后重新生成。

## 5. 修改约束（架构红线）
- **LLM 输出永不直接改权威状态**：所有权威状态变化必须经明确的命令/动作 + 校验 + 持久化（`WX-SEC-REQ-001`）。
- **离线可验证**：CI / `npm run verify` 在**无真实 LLM/图像 key、无外网**下全绿——真实模型路径用 mock/deterministic provider 替身；真实出图（orchestrator/generators/SIMULATION）env 门控、可降级、不进 CI、不泄漏 key。
- **不破坏既有能力**：不破坏"一句话造世界 / tick 模拟 / 客户端回放 / 上帝模式 / 精美出图"任何现有行为与基线证据。
- **向后兼容**：多地图为 `maps[]` 的超集，单图世界（`maps:[一个]`）仍正常加载（`WX-MAP-REQ-003`）。
- 不提交密钥、token、私有 URL、本机绝对路径；不删 upstream 的 LICENSE/版权。
- 复用 upstream 资源（如 `reference-img.png`）保留 MIT 署名。

## 6. 完成定义（DoD）
一个任务标 `done` 必须同时：Requirement 存在 / 验收标准存在 / 实现存在 / 自动测试存在并通过 /
必要运行证据存在 / 证据 manifest 校验通过 / 追踪矩阵已更新 / 无未说明跳过 / 当前 git 状态被记录 / 未把已知失败伪装成功。

## 7. 失败处理
失败 → 记录（命令/退出码/日志）→ 归类（规格/实现/环境/依赖/测试错误）→ 更新 `harness/status.json` →
证据 `notes.md` 写根因 → 只修最小相关范围 → 重跑原失败测试 → 再跑完整 Phase 验证。
同一错误连续 3 次仍失败：停止盲试，建 ADR/blocker，比较≥2 个替代方案，选最小风险方案，更新计划再继续。

## 8. 变更控制
更换核心技术或调整架构必须在 `docs/adr/` 记录决策、替代方案与理由。

## 9. 当前阶段限定
当前为 **Phase 1（自由移动 / 附身任意角色）** —— 详见 `spec/002`、`PHASES.md`、ADR-0002。Phase 0（Harness 引导）已完成并提交（见 `evidence/phase-0/`）。
路线图：**Phase 0 引导 → Phase 1 自由移动（附身任意角色，WASD+点击，边控边模拟）→ Phase 2 多地图（边缘门 + 世界地图，生成+穿行）。**
用户已决策：移动 = WASD + 点击双支持；控制某角色时其余 AI **照常活动**；多图连接 = 边缘门 + 世界地图**都要**。
