# 键盘 / 输入映射（Phase 0）

> 绝大多数键鼠输入在 **Phaser**（`systems/PlayerController.ts`、`scenes/WorldScene.ts`、`systems/CameraController.ts`），不在 React。
> React 只在两处监听键盘：`pages/Timeline.tsx`（Esc）、`panels/TimelineManagerModal.tsx`（Esc）。

| 按键/输入 | 监听位置 | 当前行为 | 层 | 是否冲突 | 后续行为（建议） |
|---|---|---|---|---|---|
| W A S D / ↑↓←→ | systems/PlayerController.ts（addKey + 每帧 computeWasdStep） | 被控角色实时移动 | Phaser | ⚠️ **可能与 React 输入框冲突**（聚焦文本框时仍可能驱动移动，见风险 #12） | 保留；加"输入聚焦时禁用游戏键"守卫 |
| 双击同方向键 | systems/player-movement.ts（noteDirectionPress） | 加速跑（体力>0） | Phaser | 否 | 保留 |
| ESC | systems/PlayerController.ts `keydown-ESC` → release | 释放当前附身 | Phaser | ⚠️ **与 React 模态 Esc 冲突**：模态打开时按 Esc 会同时关模态 **且** 释放附身 | 统一：Modal 打开时 Esc 只关 Modal，不释放控制（Phase 2/3 收敛） |
| ESC | pages/Timeline.tsx、panels/TimelineManagerModal.tsx（window/document keydown） | 关闭该全屏页/模态 | React | 见上 | PixelModal 统一 Esc 行为 + stopPropagation |
| 单击地面 | systems/PlayerController.ts（pointerdown） | 点击寻路移动被控角色 | Phaser | 否 | 保留 |
| 单击角色精灵 | scenes/WorldScene.ts → emit `character_clicked` | 选中角色（设 selectedCharId） | Phaser→React | 否 | 保留；React 仅显示轻量浮签（Phase 3，不再自动弹大面板） |
| 双击角色精灵 | scenes/WorldScene.ts:685 `toggleControlByDoubleClick` | 接管/释放该角色 | Phaser | 否 | 保留（用户锁定语义） |
| 点击门/传送区 | scenes/WorldScene.ts（door/zone pointerdown） | 进入室内 / 穿行 | Phaser | 否 | 保留 |
| 鼠标拖拽 / 滚轮 | systems/CameraController.ts（pointerdown/move） | 相机平移/缩放 | Phaser | 否 | 保留 |
| **F（互动）** | **无 — 未实现** | 教学提示写有"F互动"，但**代码中无 F 键监听**；当前互动靠单击 NPC 弹面板 | — | ⚠️ 文案与实现不符 | **Phase 3 新增** F 互动（统一进对话/交易/攻击入口）；在此之前提示文案应与实际一致 |
| Q / E / 数字键 | 无 | 未绑定 | — | 否 | Phase 3 计划：Q=任务、E=事件、F=互动（需加输入聚焦守卫） |

## 关键发现
1. **F互动未实现**：`TutorialHint`/`ControlHud` 文案宣称"F互动"，但全仓库无 F 键处理。重做 Phase 3 要真正实现 F，且在此之前不要让提示误导。
2. **ESC 双重语义冲突**：Phaser（释放附身）与 React（关模态）都吃 Esc。打开 GodPanel/时间线/沙盒时按 Esc 会连带释放附身。重做需明确优先级（有模态 → Esc 先关模态并阻止冒泡到 Phaser）。
3. **游戏键无输入聚焦守卫**：在 React 文本框（人设编辑/上帝低语/沙盒聊天）输入 WASD 时，Phaser 仍可能驱动角色移动。重做需在游戏键处理处判断 `document.activeElement` 是否为输入元素（或 Phaser `input.keyboard.enabled` 随模态开关切换）。
