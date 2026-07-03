# 活小镇第三步·演出层（spec/024，WX-UX-REQ-005~009）证据说明

- Git commit: e3a583fc36323364663f8b3e9f801e30cd442a61（分支 phase-1-free-movement，工作树含未提交的本步改动）
- Node: v24.14.1
- UTC: 2026-07-03T13:34:16Z（e2e 运行开始时刻）
- 工作目录: C:\Users\yiyin\Desktop\openworld\WorldX（仓库根）

## e2e 自建环境（不触碰 3100/3200 开发实例）

1. 世界拷贝：`output/worlds/structure-play` → 会话临时目录 `scratchpad/worlds/stage-e2e`（含 timelines DB，完全隔离）
2. 服务端：`PORT=3130 WORLD_DIR=<拷贝> npx tsx src/index.ts`（cwd=server/，离线无 key）
3. e2e 客户端：`WX_E2E_SERVER=http://localhost:3130 WX_E2E_CLIENT_PORT=3210 npx vite --config e2e/vite.e2e.config.ts`
4. 运行：`WX_E2E=1 WX_E2E_BASE_URL=http://localhost:3210 npx playwright test e2e/living-town-stage.spec.ts`
5. 收尾：只结束本会话启动的两个后台进程（记录 PID，无全局 taskkill）

## 测试结果（离线，无外网无 key）

- client vitest（client/ 目录，jsdom 独立配置）：68 文件 391 用例全过（含新增
  emotion-emoji / character-label-dom / dialogue-bubble-cap / follow-state /
  playback-degrade-integration / DailyHeadline 共 6 个新测试文件）
- 根 vitest：125 文件 947 用例全过。
- **`npm run verify` overall: OK (exit 0)**（2026-07-03 UTC ~14:03，evidence/phase-0/2026-07-03_14-03-08-e3a583f）。
  注：任务中途并行代理（spec/022 涌现实验）的三个实验测试曾以
  `configs/prompts` cwd 相对路径 ENOENT 失败（与本步骤改动零交集），其代理随后自行修复，
  最终门禁全绿。
- `test/diary-endpoint.test.ts`（WX-UX-REQ-009 回归 + 新配对用例）：16 用例全过。

## mood-emoji 截图的 fixture 播种说明（真实执行，非伪造）

离线确定性路径下 emotion 永不离开「平静」（`offline-provider.ts` 反思 `emotionShift` 恒为 0/0，
测试世界无 `character_emotion` 动作效果，`decayEmotion` 每 tick 向平静回归）——运行期自发出现
非平静表情在离线世界不可达。故 mood-emoji 用例采用与根测试播种 SQLite fixtures 同一手法：
服务端停机时对**世界拷贝**的 `timelines/<tl>/state.db` 执行
`UPDATE character_states SET emotion_valence=4, emotion_arousal=4 WHERE character_id IN ('npc_1','npc_5')`
（→ 标签「满足」😊），重启后客户端全链路（`/api/characters` → `emotionToEmoji` → `setEmotionIcon`）
为真实执行、截图为真实渲染。在线（LLM）路径下 emotionShift 非零，无需播种。

## 服务端 tick 耗时说明

本离线服务端单次 `simulateTick` 实测 ~6.5s（含并行代理在途的 planning/needs 逻辑），
「跳到明早」批量推进最多 96 tick ≈ 10 分钟——头条用例 timeout 因此设为 30 分钟，
先等 `skip-to-morning` 按钮恢复可用（服务端同步循环完成）再断言头条出现。

## 截图对应

| 截图 | Requirement | 说明 |
|---|---|---|
| playwright/dialogue-bubbles.png | WX-UX-REQ-005 | 自动播放中 NPC 头顶 DOM 对话气泡可见；运行时断言同屏可见气泡 ≤ 4 |
| playwright/mood-emoji.png | WX-UX-REQ-006 | 对话收尾刷新后名牌旁出现非平静表情符号 |
| playwright/follow-mode.png | WX-UX-REQ-007 | 「跟随」开启后相机 scroll 随目标移动；Esc 取消后 sessionStorage 记录清除 |
| playwright/daily-headline.png | WX-UX-REQ-008 | 「跳到明早」日切幕布上出现「小镇日报」头条弹报，点击可关闭 |

## 追踪矩阵待补条目（harness/requirement-traceability.json 为本任务禁区，由统一登记流程补录）

```jsonc
{ "id": "WX-UX-REQ-005", "status": "implemented", "acceptanceCriteria": ["WX-UX-AC-005"],
  "tests": ["client/src/scenes/dialogue-bubble-cap.test.ts", "client/src/systems/playback-degrade-integration.test.ts"],
  "evidence": ["evidence/living-town-step3-ux/playwright"] },
{ "id": "WX-UX-REQ-006", "status": "implemented", "acceptanceCriteria": ["WX-UX-AC-006"],
  "tests": ["client/src/config/emotion-emoji.test.ts", "client/src/objects/character-label-dom.test.ts"],
  "evidence": ["evidence/living-town-step3-ux/playwright"] },
{ "id": "WX-UX-REQ-007", "status": "implemented", "acceptanceCriteria": ["WX-UX-AC-007"],
  "tests": ["client/src/systems/follow-state.test.ts"],
  "evidence": ["evidence/living-town-step3-ux/playwright"] },
{ "id": "WX-UX-REQ-008", "status": "implemented", "acceptanceCriteria": ["WX-UX-AC-008"],
  "tests": ["client/src/ui/panels/__tests__/DailyHeadline.test.tsx"],
  "evidence": ["evidence/living-town-step3-ux/playwright"] },
{ "id": "WX-UX-REQ-009", "status": "implemented", "acceptanceCriteria": ["WX-UX-AC-009"],
  "tests": ["test/diary-endpoint.test.ts"],
  "evidence": ["evidence/living-town-step3-ux"] }
```

## 已知限制 / 遗留

- 追踪矩阵 `harness/requirement-traceability.json` 为本任务禁区文件，WX-UX-REQ-005~009
  五条待由统一登记流程补录（条目建议见任务汇报）。
- 跟拍跨图自动切换（WX-UX-REQ-007 第 2 点）在 e2e 中未单独截图：需要被跟拍 NPC 恰好自主跨图，
  离线短时间窗内不可稳定复现；其判定纯函数（shouldSwitchMapForFollow）与持久化/恢复
  （maybeReacquireFollow）已由单测覆盖，切图通道复用既有 travelToMap 旁观分支（已有多图 e2e 基线）。
- CharacterSprite 无法在 jsdom 直接单测（"phaser" 模块加载期做 canvas 特性探测即抛错、
  仓库无 canvas 原生依赖）：图标 DOM 逻辑抽为 `character-label-dom.ts` 纯函数单测，
  气泡可见性走 `dialogue-bubble-cap` 契约 + e2e 真实链路，见 spec/024 AC-005a/006b 说明。
