// client/src/systems/PlayerController.ts
// WX-MOVE-REQ-001/002/004（客户端集成）— 玩家控制薄层：
//   - 接管/释放任意角色（/api/control、/api/release；ESC 释放）
//   - WASD/方向键实时移动 + 双击同方向加速跑（体力≤0 禁用，WX-NEED-REQ-003）
//   - 受控时点击空白地面 → 寻路（复用 PathfindingManager）；WASD 按下即取消进行中的寻路
//   - 位置经 /api/move-self 节流（150ms）同步为权威坐标
// 全部移动数学（微步碰撞/贴墙滑行/逃逸/边界）在 player-movement.ts，已离线单测；
// 本类只做 Phaser 输入读取、精灵驱动与网络同步，不含任何碰撞判定逻辑。

import Phaser from "phaser";
import type { MapManager } from "./MapManager";
import type { PathfindingManager } from "./PathfindingManager";
import type { CharacterSprite } from "../objects/CharacterSprite";
import {
  computeWasdStep,
  createSprintState,
  noteDirectionPress,
  releaseSprint,
  gateSprintByStamina,
  isPixelWalkable,
  snapToNearestWalkable,
  SPRINT_SPEED_MULTIPLIER,
  type Dir,
  type MoveKeys,
  type SprintState,
} from "./player-movement";
import { apiClient } from "../ui/services/api-client";

const MOVE_SELF_THROTTLE_MS = 150;

export class PlayerController {
  private controlledId: string | null = null;
  private sprite: CharacterSprite | null = null;

  // /api/move-self 节流状态。
  private lastSyncAt = 0;
  private lastSentX = 0;
  private lastSentY = 0;

  private wasMoving = false;
  private sprint: SprintState = createSprintState();
  // Phase 4：被控角色当前体力（由 NeedsHud 经 needs_update 广播）。≤0 禁用加速跑。
  private controlledStamina = 100;

  private keyW?: Phaser.Input.Keyboard.Key;
  private keyA?: Phaser.Input.Keyboard.Key;
  private keyS?: Phaser.Input.Keyboard.Key;
  private keyD?: Phaser.Input.Keyboard.Key;
  private keyUp?: Phaser.Input.Keyboard.Key;
  private keyDown?: Phaser.Input.Keyboard.Key;
  private keyLeft?: Phaser.Input.Keyboard.Key;
  private keyRight?: Phaser.Input.Keyboard.Key;

  constructor(
    private scene: Phaser.Scene,
    private mapManager: MapManager,
    private pathfinder: PathfindingManager,
    private getSprite: (id: string) => CharacterSprite | undefined,
    private eventBus: Phaser.Events.EventEmitter,
  ) {
    const kb = scene.input.keyboard;
    if (kb) {
      const K = Phaser.Input.Keyboard.KeyCodes;
      this.keyW = kb.addKey(K.W);
      this.keyA = kb.addKey(K.A);
      this.keyS = kb.addKey(K.S);
      this.keyD = kb.addKey(K.D);
      this.keyUp = kb.addKey(K.UP);
      this.keyDown = kb.addKey(K.DOWN);
      this.keyLeft = kb.addKey(K.LEFT);
      this.keyRight = kb.addKey(K.RIGHT);
      kb.on("keydown-ESC", () => {
        if (this.controlledId) void this.release();
      });

      // 双击方向键加速跑：按**真实 keydown 事件**喂入纯逻辑（事件驱动，不漏两次按下
      // 之间的抬起）；event.repeat 过滤系统自动重复；用 DOM 事件时间戳（真实按键时刻），
      // 不受帧率/事件队列延迟影响。
      const onDirDown = (dir: Dir) => (_key: unknown, event?: KeyboardEvent) => {
        if (!this.controlledId) return;
        if (event?.repeat) return;
        if (this.controlledStamina <= 0) return; // 体力耗尽 → 不进入加速跑。
        const now = event?.timeStamp ?? performance.now();
        this.sprint = noteDirectionPress(this.sprint, dir, now);
      };
      this.keyW?.on("down", onDirDown("up"));
      this.keyUp?.on("down", onDirDown("up"));
      this.keyS?.on("down", onDirDown("down"));
      this.keyDown?.on("down", onDirDown("down"));
      this.keyA?.on("down", onDirDown("left"));
      this.keyLeft?.on("down", onDirDown("left"));
      this.keyD?.on("down", onDirDown("right"));
      this.keyRight?.on("down", onDirDown("right"));
    }

    // 受控时点击空白地面 → 寻路移动（点到精灵/交互物不触发，交给既有 character_clicked）。
    scene.input.on(
      "pointerdown",
      (pointer: Phaser.Input.Pointer, currentlyOver: Phaser.GameObjects.GameObject[]) => {
        if (!this.controlledId || !this.sprite) return;
        if (currentlyOver && currentlyOver.length > 0) return;
        void this.handleGroundClick(pointer.worldX, pointer.worldY);
      },
    );

    // UI（ControlHud / CharacterDetail / WorldScene 双击）发来的接管/释放请求。
    this.eventBus.on("control_take", (charId: string) => {
      void this.takeControl(charId);
    });
    this.eventBus.on("control_release", () => {
      void this.release();
    });

    // Phase 4：接收被控角色体力，体力≤0 时立即退出加速跑（软惩罚，WX-NEED-REQ-003）。
    this.eventBus.on("needs_update", (payload: { characterId: string | null; stamina: number }) => {
      if (payload.characterId && payload.characterId === this.controlledId) {
        this.controlledStamina = payload.stamina;
        this.sprint = gateSprintByStamina(this.sprint, this.controlledStamina);
      }
    });
  }

  get controlledCharacterId(): string | null {
    return this.controlledId;
  }

  /** 当前是否处于双击加速跑（供 e2e/调试只读）；体力≤0 时恒为 false。 */
  get sprinting(): boolean {
    return this.controlledStamina > 0 && this.sprint.sprinting;
  }

  async takeControl(charId: string): Promise<void> {
    if (this.controlledId === charId) return;
    const sprite = this.getSprite(charId);
    if (!sprite) return;

    if (this.controlledId) {
      // 切换目标：先摘掉旧高亮（服务端亦保证 MVP 单控）。
      this.getSprite(this.controlledId)?.setControlHighlight(false);
    }

    try {
      await apiClient.controlCharacter(charId);
    } catch (e) {
      console.warn("[PlayerController] control failed:", e);
      return;
    }

    this.controlledId = charId;
    this.sprite = sprite;
    this.wasMoving = false;
    this.sprint = createSprintState();
    this.controlledStamina = 100; // 重置，待 NeedsHud 首次广播真实体力。

    sprite.stopMoving();
    // 防"附身即卡死"（WX-MOVE-REQ-002）：stopMoving() 冻结在寻路切角/摆位的瞬时位置，
    // 可能落在阻挡格 → 吸附（BFS）到最近可走格；computeWasdStep 的逃逸模式为二道保险。
    if (!isPixelWalkable(this.mapManager, Math.round(sprite.x), Math.round(sprite.y))) {
      const snapped = snapToNearestWalkable(this.mapManager, sprite.x, sprite.y);
      if (snapped) sprite.setPosition(snapped.x, snapped.y);
    }
    sprite.setControlHighlight(true);

    this.lastSentX = Math.round(sprite.x);
    this.lastSentY = Math.round(sprite.y);
    this.publishDebugState(this.lastSentX, this.lastSentY);
    this.eventBus.emit("control_changed", {
      characterId: charId,
      name: sprite.characterName,
    });
  }

  async release(): Promise<void> {
    const id = this.controlledId;
    if (!id) return;
    this.sprite?.setControlHighlight(false);
    this.sprite?.stopMoving();
    this.wasMoving = false;
    this.sprint = createSprintState();
    this.controlledId = null;
    this.sprite = null;
    this.publishDebugState(0, 0);
    this.eventBus.emit("control_changed", { characterId: null, name: null });
    try {
      await apiClient.releaseCharacter(id);
    } catch (e) {
      console.warn("[PlayerController] release failed:", e);
    }
  }

  /** 每帧调用（WorldScene.update）：WASD 实时位移 + 行走动画/朝向 + 权威同步。 */
  update(deltaMs: number): void {
    if (!this.controlledId || !this.sprite) return;

    const keys = this.readKeys();
    const anyKey = keys.up || keys.down || keys.left || keys.right;

    if (!anyKey) {
      // 松开全部方向键：退出加速、停止行走动画、恢复待机。
      this.sprint = releaseSprint(this.sprint);
      this.stopWalkAnimation();
      return;
    }

    // WASD 按下 → 立即取消进行中的点击寻路（玩家手动输入优先）。
    if (this.sprite.isMoving) this.sprite.stopMoving();

    // 与角色自身寻路/游走同速（CharacterSprite.getWalkSpeed）；加速跑 ×2（体力>0 才生效）。
    const speed = this.sprite.getWalkSpeed() * (this.sprinting ? SPRINT_SPEED_MULTIPLIER : 1);
    const next = computeWasdStep(
      this.mapManager,
      { x: this.sprite.x, y: this.sprite.y },
      keys,
      deltaMs,
      speed,
    );

    if (next.moved) {
      this.sprite.setPosition(next.x, next.y);
      // 复用精灵四向行走帧（WX-MOVE-REQ-002：朝向随移动更新 + 行走动画）。
      if (next.direction) this.sprite.walkStep(next.direction);
      this.wasMoving = true;
      this.publishDebugState(next.x, next.y);
      this.syncPosition(false);
    } else {
      // 完全被墙/边界挡住：停止行走动画，仅朝输入方向转身。
      this.stopWalkAnimation();
      if (next.direction) {
        const dx = next.direction === "right" ? 1 : next.direction === "left" ? -1 : 0;
        const dy = next.direction === "down" ? 1 : next.direction === "up" ? -1 : 0;
        this.sprite.faceTowards(this.sprite.x + dx * 16, this.sprite.y + dy * 16);
      }
    }
  }

  private stopWalkAnimation(): void {
    if (this.wasMoving) {
      this.sprite?.stopWalkStep();
      this.wasMoving = false;
    }
  }

  private async handleGroundClick(worldX: number, worldY: number): Promise<void> {
    if (!this.controlledId || !this.sprite) return;
    const grid = this.mapManager.pixelToGrid(worldX, worldY);
    if (!this.mapManager.isWalkable(grid.gx, grid.gy)) return;

    const path = await this.pathfinder.findPath(this.sprite.x, this.sprite.y, worldX, worldY);
    if (!path || path.length === 0 || !this.sprite) return;

    this.sprite.walkAlongPath(path, () => {
      this.syncPosition(true);
    });
  }

  /** 只读 e2e 调试钩子 window.__WX_CONTROL__（e2e/helpers.ts 契约；不参与权威状态）。 */
  private publishDebugState(x: number, y: number): void {
    if (typeof window === "undefined") return;
    (window as unknown as { __WX_CONTROL__?: unknown }).__WX_CONTROL__ = this.controlledId
      ? { id: this.controlledId, x, y }
      : null;
  }

  private readKeys(): MoveKeys {
    return {
      up: !!(this.keyW?.isDown || this.keyUp?.isDown),
      down: !!(this.keyS?.isDown || this.keyDown?.isDown),
      left: !!(this.keyA?.isDown || this.keyLeft?.isDown),
      right: !!(this.keyD?.isDown || this.keyRight?.isDown),
    };
  }

  /** 位置经 /api/move-self 同步（150ms 节流；force=true 用于寻路到达等收尾点）。 */
  private syncPosition(force: boolean): void {
    if (!this.controlledId || !this.sprite) return;
    const now = performance.now();
    if (!force && now - this.lastSyncAt < MOVE_SELF_THROTTLE_MS) return;

    const x = Math.round(this.sprite.x);
    const y = Math.round(this.sprite.y);
    if (!force && x === this.lastSentX && y === this.lastSentY) return;

    this.lastSyncAt = now;
    this.lastSentX = x;
    this.lastSentY = y;
    this.publishDebugState(x, y);
    void apiClient.moveSelf(this.controlledId, x, y).catch((e) => {
      // 服务端拒绝（不可走/越界）只告警不回拽——本地为表现层真值，权威侧自会钳制。
      console.warn("[PlayerController] move-self rejected:", e);
    });
  }
}
