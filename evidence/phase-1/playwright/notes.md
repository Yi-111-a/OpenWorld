# Phase 1 — Playwright 实跑证据（WX-MOVE-REQ-002 / 006）

本目录是 TASK-P1-004（客户端自由移动）AC-002 / AC-006 要求的浏览器层实跑截图证据，
来自真实执行（非伪造，见 CLAUDE.md §4）。

## 运行环境

- 命令：`WX_E2E=1 WX_E2E_BASE_URL=http://localhost:3201 npx playwright test --reporter=list`
- 工作目录：`WorldX/.claude/worktrees/practical-herschel-4d62ce`（git worktree，分支 `claude/practical-herschel-4d62ce`）
- UTC：2026-06-26T05:50:12Z
- Git commit：`f5f911f`（工作树含本任务改动：`client/src/scenes/WorldScene.ts` 只读 e2e 钩子、`e2e/*.spec.ts`、`e2e/helpers.ts`、`e2e/vite.e2e.config.ts`）
- Node：v24.14.1 ／ Playwright：1.61.1（chromium）
- 退出码：0（2 passed）

## 可玩世界

- 服务端：`WX_OFFLINE=1 PORT=3110 npx tsx server/src/index.ts`（离线确定性 provider，无 LLM key、无外网）
- 世界目录：`library/worlds/world_2026-04-19T17-12-41`（含 `map/06-final.tmj`(collision 图层) + `map/06-background.png` + 各角色 `characters/<id>/spritesheet.png`）
- 客户端：`npx vite --config e2e/vite.e2e.config.ts`（端口 3201，代理 `/api`、`/assets`、`/ws` → 3110）
- 说明：默认 3100 端口被一个**旧版、无 Phase 1 路由**的服务端占用（`Cannot POST /api/control`），
  故本次用独立端口 3110 起当前 worktree 的服务端，并用 e2e 专用 Vite 配置把客户端代理指向它；未杀任何既有进程。

## 用例与断言

### free-movement.png — WX-MOVE-REQ-002 / AC-002
- 点击真实角色精灵（坐标取自 `WorldScene` 只读钩子 `window.__WX_SCENE__`）→ 既有 `character_clicked` → `take-control` → 接管。
- 按住 `ArrowRight` 800ms → 被控角色权威 x **增加 ≥24px**（断言通过），且**落点 `isWalkable` 为真**（断言通过）。
- 截图可见：被控角色脚下黄色接管高亮环 + 底部「控制中…」HUD + 右侧角色面板。
- `Esc` 释放后 `control-active` 隐藏（断言通过）。

### player-dialogue.png — WX-MOVE-REQ-006 / AC-006
- 接管发起方后点击**另一个**真实角色精灵 → 既有 `character_clicked` → `initiatePlayerDialogue` → `POST /api/player-dialogue`（既有对话执行路径，落库经既有校验，不被 LLM 直写）。
- 离线确定性 provider 下发起方头顶出现对话气泡（`.character-dialogue-bubble` 可见，断言通过）。
- 截图可见：对话气泡「……（离线占位台词）」+ 左下「Dialogues」面板出现该轮对话。

## 手玩复评修复（同属 WX-MOVE-REQ-002）

实跑手玩发现并修复 3 处客户端集成问题，均有 e2e 行为断言守护：
1. **接管时 WASD/方向键同时平移了相机** → `CameraController` 监听 `control_changed`，接管期间禁用键盘平移（仍可鼠标拖拽）。e2e 断言：按住 `ArrowRight` 后相机 `scroll` 不变（±1px）。
2. **WASD 移动无行走动画**（只切到待机帧）→ `CharacterSprite.walkStep/stopWalkStep` 逐帧驱动四向行走帧；`PlayerController.update` 移动时调用、松键时停。e2e 断言：移动中 `controlledWalking()` 为真、松键后为假。
3. **客户端环境游走会拖拽被控角色**（潜在冲突）→ `updateAmbientMovement(now, controlledId)` 跳过被控角色（呼应"被控角色暂停 AI"）。
4. **被控时移动太慢** → WASD 速度由写死的 150px/s 改为 `CharacterSprite.getWalkSpeed()`，与角色自己寻路/游走**完全同速**（随体型缩放）。

## 新增功能：双击方向键加速跑（2×）

- 双击同一方向键并保持 → 以正常速度的 **2×** 奔跑；松开全部方向键退出。
- 检测为**事件驱动**（按 Phaser keydown 事件 + DOM `event.timeStamp` 判定双击窗口 300ms），不依赖帧率，规避无头浏览器 rAF 节流导致的误判。纯逻辑 `noteDirectionPress/releaseSprint` 由 `test/player-movement.test.ts` 单测覆盖（窗口内/外、跨方向、松键退出、2× 位移比）。
- e2e（`sprint.png`）断言：双击 `ArrowRight` 后 `controlledSprinting()` 为真、松键后为假。
- 注：Playwright 串行执行（`workers:1`）—— 所有用例共享单台服务端且接管为单例，并行会抢夺控制状态。

## 备注

- 纯逻辑（碰撞/边界/推进、控制/落库、边控边模拟、对话往返落库）已由 `test/*.test.ts` 离线覆盖；
  本目录补齐浏览器层「真实输入→位移/对话 + 截图」证据。
- `__WX_SCENE__` 为只读调试钩子（与既有 `__WX_CONTROL__` 同源思路），仅用于在低缩放整图视图下精确点击真实精灵，
  不参与任何权威状态变更（接管走 `/api/control`、移动走 `/api/move-self`、对话走 `/api/player-dialogue`）。
- 完整 list 报告见 `run-log.txt`；每用例结束态截图另存于 `output/<用例>/test-finished-1.png`。
