// client/src/systems/PlayerController.ts
// WX-MOVE-REQ-001/002/004（客户端集成）— 玩家控制层：
//   - 接管/释放任意角色（调用 /api/control、/api/release）
//   - WASD/方向键实时移动（纯逻辑见 player-movement.ts）+ 点击地面寻路（复用 PathfindingManager）
//   - 移动经 /api/move-self 节流同步为权威坐标
// 纯移动数学在 player-movement.ts 已离线单测；本类是 Phaser 输入/精灵/网络的薄集成层。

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
  private lastSyncAt = 0;
  private lastSentX = 0;
  private lastSentY = 0;
  private wasMoving = false;
  private sprint: SprintState = createSprintState();
  // Phase 4：被控角色当前体力（由 NeedsHud 轮询广播）。≤0 时禁用加速跑（WX-NEED-REQ-003）。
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

      // 双击方向键加速跑：按**真实 keydown 事件**喂入纯逻辑（事件驱动，不漏抬起）。
      // emitOnRepeat 默认 false，再以 event.repeat 兜底过滤系统自动重复。
      const onDirDown = (dir: Dir) => (_key: unknown, event?: KeyboardEvent) => {
        if (!this.controlledId) return;
        if (event?.repeat) return;
        if (this.controlledStamina <= 0) return; // 体力耗尽 → 不进入加速跑。
        // 用 DOM 事件时间戳（按键真实发生时刻），不受帧率/事件队列处理延迟影响。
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

    // 受控时点击空白地面 → 寻路移动（点到角色精灵不触发，交给既有 character_clicked）。
    scene.input.on(
      "pointerdown",
      (pointer: Phaser.Input.Pointer, currentlyOver: Phaser.GameObjects.GameObject[]) => {
        if (!this.controlledId || !this.sprite) return;
        if (currentlyOver && currentlyOver.length > 0) return; // 命中精灵/交互物，忽略
        void this.handleGroundClick(pointer.worldX, pointer.worldY);
      },
    );

    // UI（ControlHud / CharacterDetail）发来的接管/释放请求。
    this.eventBus.on("control_take", (charId: string) => {
      void this.takeControl(charId);
    });
    this.eventBus.on("control_release", () => {
      void this.release();
    });

    // Phase 4：接收被控角色体力，体力≤0 时立即退出加速跑（软惩罚）。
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
      // 切换：先释放旧的（服务端亦保证 MVP 单控）。
      const prev = this.getSprite(this.controlledId);
      prev?.setControlHighlight(false);
    }

    try {
      await apiClient.controlCharacter(charId);
    } catch (e) {
      console.warn("[PlayerController] control failed:", e);
      return;
    }

    this.controlledId = charId;
    this.sprite = sprite;
    this.controlledStamina = 100; // 重置，待 NeedsHud 首次广播真实体力。
    sprite.stopMoving();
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

  private async handleGroundClick(worldX: number, worldY: number): Promise<void> {
    if (!this.controlledId || !this.sprite) return;
    const grid = this.mapManager.pixelToGrid(worldX, worldY);
    if (!this.mapManager.isWalkable(grid.gx, grid.gy)) return;

    const path = await this.pathfinder.findPath(
      this.sprite.x,
      this.sprite.y,
      worldX,
      worldY,
    );
    if (!path || path.length === 0 || !this.sprite) return;

    this.sprite.walkAlongPath(path, () => {
      this.syncPosition(true);
    });
  }

  /** 每帧调用：处理 WASD 实时位移（含行走动画与朝向）。 */
  update(deltaMs: number): void {
    if (!this.controlledId || !this.sprite) return;

    const keys = this.readKeys();

    if (!keys.up && !keys.down && !keys.left && !keys.right) {
      // 松开全部方向键：退出加速、停止行走动画、恢复待机。
      this.sprint = releaseSprint(this.sprint);
      if (this.wasMoving) {
        this.sprite.stopWalkStep();
        this.wasMoving = false;
      }
      return;
    }

    // WASD 取消正在进行的点击寻路。
    if (this.sprite.isMoving) this.sprite.stopMoving();

    // 与角色自己寻路/游走同速（CharacterSprite.getWalkSpeed）；加速跑 ×1.5（体力>0 才生效）。
    const sprinting = this.controlledStamina > 0 && this.sprint.sprinting;
    const speed = this.sprite.getWalkSpeed() * (sprinting ? SPRINT_SPEED_MULTIPLIER : 1);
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
      this.syncPosition(false);
    } else {
      // 撞墙/出界完全挡住：停止行走动画，仅更新朝向。
      if (this.wasMoving) {
        this.sprite.stopWalkStep();
        this.wasMoving = false;
      }
      const dx = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
      const dy = (keys.down ? 1 : 0) - (keys.up ? 1 : 0);
      if (dx !== 0 || dy !== 0) {
        this.sprite.faceTowards(this.sprite.x + dx * 16, this.sprite.y + dy * 16);
      }
    }
  }

  // 暴露给 e2e 的只读调试钩子（不参与权威状态）。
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
      // 服务端拒绝（不可走/越界）时，回退到上一个合法权威坐标。
      console.warn("[PlayerController] move-self rejected:", e);
    });
  }
}
