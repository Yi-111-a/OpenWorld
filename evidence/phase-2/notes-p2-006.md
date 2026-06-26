# TASK-P2-006 证据 — 穿行落点与位置稳定性收尾（WX-MAP-REQ-007 / WX-MAP-AC-007）

- cwd：`WorldX`（worktree：`.claude/worktrees/practical-herschel-4d62ce`，分支 `phase-2-multi-map`）
- 基线 commit（实现提交前 HEAD）：`8c0252d`
- node：`v24.14.1`　playwright：`1.61.1`
- 生成 UTC：`2026-06-26T11:17:47Z`
- 全程离线（`WX_OFFLINE=1`），无真实 LLM/图像 key、无外网。

## 修复内容（对应 spec/003 WX-MAP-REQ-007 a/b/c）

- **(a) 传送口落在路网、与路相连、贴近所选边**　`generators/map/src/compose-worlds.mjs`
  - `portalOnSide(grid,gw,gh,tile,side,mainAreaPoints)`：优先取该图真实路网节点（`mainAreaPoints`，互相连通）里**离指定边最近**者；无路网点时用 `largestWalkableComponent` 取**最大连通可走块**中离该边最近的格（绝不落孤立可走块）。
  - CLI 块加 `import.meta.url===argv[1]` 守卫 → 模块可被单测无副作用导入。
- **(b) 角色位置稳定**　`client/src/systems/MapManager.ts` + `client/src/scenes/WorldScene.ts`
  - `getRandomWalkablePointInLocation` 增 `seedKey`，按角色 id 播种确定性取点（`pickPoolIndex`），取代 `Math.random`；`WorldScene.getCharacterPlacement` 传 `seedKey:char.id`。无服务端权威 x,y 的角色每次重建落同一格 → 一次穿行只移动被传送者，其余人不漂移。
- **(c) 到达不弹回**　`server/src/core/map-travel.ts` + `client/src/scenes/WorldScene.ts`
  - 服务端落点直接用 `toPortal`（去掉 +64 人工向内偏移）。
  - 客户端 ① 到达冷却 `doorCooldownUntil`（穿行重载后 1.5s 内忽略门近邻自动穿行）；② **离开再武装**：落点附近的门先压制（`suppressedDoorKeys`），被控角色走出释放半径（72px > 触发半径 36px，迟滞）后才重新可触发——从根本上消除"落在返回门点即弹回"（不依赖计时窗口，故不抖动）。

## 离线门禁 `npm run verify`（全绿）

```
structure        : OK（7 项）
trace-links      : OK（含负向自检）
typecheck-server : OK
typecheck-client : OK
tests (vitest)   : Test Files 20 passed (20) / Tests 103 passed (103)
overall          : OK (exit 0)
```

新增单测（15 例，离线确定性）：
- `test/portal-connectivity.test.ts` — portalOnSide 四向取最近路网点 / 落点∈路网点集合 / 确定性；无路网点兜底落最大连通块（不落孤立块）；composeWorlds 复用真实示例世界后 portal 精确等于各图某 mainAreaPoint、east 取最大 x / west 取最小 x、两次 compose 完全一致。
- `test/placement-stability.test.ts` — 同 id 多次/跨重建落同格、忽略 Math.random、一批角色重算与首次一致且非全部塌缩、无 seedKey 仍返回可走点。
- `test/travel-landing.test.ts` — resolveTravel landing 精确等于 toPortal（无偏移）、缺 toPortal 回退首个 mainAreaPoint。

## 浏览器回归（env 门控 `WX_E2E=1`，不进 CI）

服务端 `WX_OFFLINE=1 PORT=3111 WORLD_DIR=<world> npx tsx server/src/index.ts`；客户端 `WX_E2E_SERVER=http://localhost:3111 WX_E2E_CLIENT_PORT=3202 npx vite --config e2e/vite.e2e.config.ts`；`WX_E2E=1 WX_E2E_BASE_URL=http://localhost:3202 npx playwright test ...`。

- **多图穿行**（`e2e/multi-map-travel.spec.ts`，世界 = 离线合成 `main_street`+`yamen`，主街→衙门 toPortal=(808,1000) 即返回门点）：
  - **稳定性 3/3**（每次以全新世界 DB 复位，避免穿行落库逐次抽干主街角色）：
    ```
    run 1: main_street=3 → 1 passed
    run 2: main_street=3 → 1 passed
    run 3: main_street=3 → 1 passed
    STABILITY: 3/3 passed
    ```
  - 断言覆盖：穿行后激活图变 `yamen`、衙门角色按 mapId 重建非空、控制自动保持、落点 y>700（贴近衙门南门/路点）、切图后方向键右移 x 增大（且因"离开再武装"未弹回）。
  - 截图：`evidence/phase-2/playwright/travel-yamen.png`、`travel-yamen-moved.png`。
- **单图 Phase 1 回归**（`e2e/free-movement.spec.ts` ×2 + `e2e/player-dialogue.spec.ts` ×1，世界 = 复用单图库世界 `world_2026-04-19T08-31-24`，`/api/maps` multiMap=false 走原根路径）：
  ```
  ok 1 free-movement › 接管后右移≥24px 且落点可走、高亮被控
  ok 2 free-movement › 双击方向键加速跑
  ok 3 player-dialogue › 接管后点击另一角色发起对话并显示气泡
  3 passed
  ```
  → 单图世界 Phase 0/1 行为不变（多图分支均 guard）。

## 复现实验环境备注

- 多图穿行 e2e 为**有状态**（每次穿行把一个主街角色落库到衙门）；连续多跑同一服务端 DB 会逐步抽干主街 → 初次 `waitForCharacters` 超时。稳定性验证时每跑前以全新世界目录（无 timeline DB）复位（服务端按世界配置重新播种 main_street=3 / yamen=2）。此为测试环境约束，非代码缺陷。
- 跨图穿行的 DB 位于世界目录内（per-timeline），`output/worlds/*/` 已 gitignore，不入库。
