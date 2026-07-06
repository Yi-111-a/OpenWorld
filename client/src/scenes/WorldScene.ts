import Phaser from "phaser";
import { EventBus } from "../EventBus";
import { MapManager } from "../systems/MapManager";
import { PathfindingManager } from "../systems/PathfindingManager";
import { CharacterMovement } from "../systems/CharacterMovement";
import { PlaybackController } from "../systems/PlaybackController";
import {
  persistAutoPlayForReload as persistAutoPlayFlag,
  consumeAutoPlayRestoreFlag,
} from "../systems/autoplay-reload-restore";
import { CameraController } from "../systems/CameraController";
import { PlayerController } from "../systems/PlayerController";
import { CharacterSprite } from "../objects/CharacterSprite";
import { getCharacterColor, actionToEmoji, createCharacterDisplayMetrics } from "../config/game-config";
import { emotionToEmoji } from "../config/emotion-emoji";
import { activityToEmoji } from "../config/activity-emoji";
import { countVisibleBubbles, shouldDeferDialogueTurn } from "./dialogue-bubble-cap";
import { readFollowedCharId, writeFollowedCharId, shouldSwitchMapForFollow } from "../systems/follow-state";
import { apiClient } from "../ui/services/api-client";
import {
  isMultiMap,
  getActiveMapId,
  setActiveMapId,
  outgoingEdges,
} from "../systems/map-state";
import type { CharacterInfo, DialogueEventData, SimulationEvent } from "../types/api";

type DialoguePlaybackTurn = {
  speaker: string;
  content: string;
  innerMonologue?: string;
  participants?: string[];
};

type DialoguePlaybackLane = {
  queue: DialoguePlaybackTurn[];
  timer: Phaser.Time.TimerEvent | null;
};

// Frontend-only dialogue playback tuning. Search these names to adjust pacing.
const FRONTEND_DIALOGUE_BUBBLE_MS = 5000;
const FRONTEND_DIALOGUE_INNER_MONOLOGUE_TAIL_MS = 1500;
// WX-UX-REQ-005：气泡并发上限达到时，隔多久重新检查一次是否有空位。
const DIALOGUE_BUBBLE_CAP_RETRY_MS = 400;

// 边缘门自动穿行的近邻触发半径 / 离开再武装半径（像素）。释放半径 > 触发半径，形成迟滞，避免门口抖动。
const DOOR_TRIGGER_RADIUS = 36;
const DOOR_RELEASE_RADIUS = 72;

// 角色点击：单击=出现人物面板；双击=接管/再次双击=释放。双击判定窗口（毫秒）。
const CHARACTER_DOUBLE_CLICK_MS = 300;

export class WorldScene extends Phaser.Scene {
  private mapManager!: MapManager;
  private pathfinder!: PathfindingManager;
  private characterMovement!: CharacterMovement;
  private characterSprites: Map<string, CharacterSprite> = new Map();
  private playbackController!: PlaybackController;
  private cameraController!: CameraController;
  private playerController!: PlayerController;
  private eventBus!: Phaser.Events.EventEmitter;
  private entityLayer!: Phaser.GameObjects.Container;
  private dialoguePlaybackLanes: Map<string, DialoguePlaybackLane> = new Map();
  private dialogueEventChain: Promise<void> = Promise.resolve();
  private mapPixelWidth = 8192;
  private mapPixelHeight = 4608;
  private walkableOverlay: Phaser.GameObjects.Graphics | null = null;
  private regionBoundsOverlay: Phaser.GameObjects.Container | null = null;
  private mainAreaPointsOverlay: Phaser.GameObjects.Graphics | null = null;
  private interactiveObjectsOverlay: Phaser.GameObjects.Container | null = null;
  private interactiveHoverGraphics: Phaser.GameObjects.Graphics | null = null;
  private interactiveHoverLabelContainer: Phaser.GameObjects.Container | null = null;
  private interactiveHoverLabelText: Phaser.GameObjects.Text | null = null;
  private interactiveHoverLabelBg: Phaser.GameObjects.Graphics | null = null;
  private lastObservedDay: number | null = null;
  private isReplaying = false;
  // 对话期间冻结世界：暂停 tick（时间）+ 环境游走，所有人不动。由 React 的 dialogue_active 驱动。
  private dialogueFreeze = false;
  // 多地图（WX-MAP-REQ-005）：当前图的边缘门 + 穿行中标记。
  private mapDoors: { toMapId: string; x: number; y: number; name: string }[] = [];
  private traveling = false;
  // 到达冷却：穿行重载后短时间内忽略"门近邻自动穿行"，避免落在返回门点立即被弹回。
  private doorCooldownUntil = 0;
  // 角色单/双击判定：记录每个角色上次点击时刻 + 待确认的"单击"延时器。
  private lastCharacterClickAt: Map<string, number> = new Map();
  private characterClickTimers: Map<string, Phaser.Time.TimerEvent> = new Map();
  // 离开再武装：到达时落在门点（如返回门）上的门先被压制，待被控角色走出释放半径后才重新可触发，
  // 从根本上消除"落点即弹回"（不依赖计时窗口，故不会因加载耗时而漂移/抖动）。
  private suppressedDoorKeys = new Set<string>();
  private tickPlaybackActive = false;
  private tickPlaybackEventsFlushed = false;
  private pendingPlaybackAsyncOps = 0;
  private pendingDialogueCleanupTimers = 0;
  private playbackCompletionCheckTimer: Phaser.Time.TimerEvent | null = null;

  constructor() {
    super("WorldScene");
  }

  create() {
    console.log("[WorldScene] create() called");
    this.eventBus = EventBus.instance;
    this.traveling = false; // 场景重建后复位（类字段不随 restart 重置）。
    let tiledJSON: any = null;

    try {
      tiledJSON = this.cache.json.get("world-map");
      this.mapManager = new MapManager();
      this.mapManager.loadFromTiledJSON(tiledJSON);
      console.log("[WorldScene] Map parsed:", this.mapManager.getAllLocationIds());
    } catch (e) {
      console.error("[WorldScene] Failed to parse map:", e);
      this.mapManager = new MapManager();
    }

    const hasBg = this.textures.exists("world-base");
    let bgWidth = 8192;
    let bgHeight = 4608;
    if (hasBg) {
      const bg = this.add.image(0, 0, "world-base").setOrigin(0, 0);
      bgWidth = bg.width;
      bgHeight = bg.height;
      console.log(`[WorldScene] Background loaded: ${bgWidth}x${bgHeight}`);
    } else {
      console.warn("[WorldScene] Background texture not found, using fallback");
      this.add.rectangle(bgWidth / 2, bgHeight / 2, bgWidth, bgHeight, 0x2d4a3e);
    }

    this.entityLayer = this.add.container(0, 0);
    this.entityLayer.setDepth(10);
    this.mapPixelWidth = bgWidth;
    this.mapPixelHeight = bgHeight;
    this.setupInteractiveObjectHover();

    this.pathfinder = new PathfindingManager(this.mapManager);

    const initialCenter = { x: bgWidth / 2, y: bgHeight / 2 };
    this.cameraController = new CameraController(this, bgWidth, bgHeight, initialCenter);
    console.log("[WorldScene] Camera centered on:", initialCenter);

    this.characterMovement = new CharacterMovement(
      this.mapManager,
      this.pathfinder,
      this.characterSprites
    );

    this.playbackController = new PlaybackController(this.eventBus);
    this.playbackController.on("event", this.handleSimEvent, this);

    this.playerController = new PlayerController(
      this,
      this.mapManager,
      this.pathfinder,
      (id) => this.characterSprites.get(id),
      this.eventBus,
    );

    this.exposeE2eSceneHook();

    // 多地图：渲染当前图的边缘门 + 监听世界地图穿行请求（WX-MAP-REQ-005）。
    this.renderMapDoors();
    this.eventBus.on("travel_to_map", (toMapId: string) => {
      void this.travelToMap(toMapId);
    });

    // Phase 3（UI 重设计）：React 的 F 互动请求玩家主动对话（受控角色 → 目标）。
    // 复用既有 initiatePlayerDialogue（保留精灵气泡 + dialogue 事件单一来源，零重复），
    // 完成后回发 player_dialogue_result 供 React 解锁/提示/进入对话态。单击不再自动发起对话。
    this.eventBus.on(
      "request_player_dialogue",
      (p: { initiatorId: string; targetId: string }) => {
        if (p?.initiatorId && p?.targetId) {
          void this.initiatePlayerDialogue(p.initiatorId, p.targetId);
        }
      },
    );

    // 自由多轮对话（WX-MOVE-REQ-007）：WorldScene 是唯一对话 API 执行者——React 只发总线意图。
    // say → 续接一轮（玩家原文轮 + NPC 回话轮，作为 dialogue 事件流式追加到同一会话）；
    // end → 收尾（写记忆 + 删会话），完成后回发 player_dialogue_closed 供 React 解冻收尾。
    this.eventBus.on(
      "player_dialogue_say",
      (p: { conversationId: string; characterId: string; message: string }) => {
        if (p?.conversationId && p?.characterId && typeof p.message === "string") {
          void this.sayInPlayerDialogue(p.conversationId, p.characterId, p.message);
        }
      },
    );
    this.eventBus.on(
      "player_dialogue_end",
      (p: { conversationId: string }) => {
        if (p?.conversationId) void this.endPlayerDialogue(p.conversationId);
      },
    );

    // 对话开始/结束冻结/恢复世界：暂停时间推进 + 环境游走，并立即停下所有人当前的走动。
    this.eventBus.on("dialogue_active", (active: boolean) => {
      this.dialogueFreeze = !!active;
      if (active) {
        for (const sprite of this.characterSprites.values()) sprite.stopMoving();
      }
    });

    // 角色交互模型：单击 → 出现人物面板（character_clicked）；双击 → 接管/再次双击 → 释放。
    // 受控时"确认单击"另一个角色 → 玩家主动发起对话（WX-MOVE-REQ-006），双击则取消该对话、改为切换控制。
    // 见 onSpriteClick / toggleControlByDoubleClick / onConfirmedSingleClick。

    // WX-UX-REQ-007：跟拍意图跨整页重载持久化（sessionStorage），供跨图换页/重载后恢复。
    // "followed_character_changed" 回发给 React（App.tsx）同步 followedCharId 高亮态——
    // follow_character/unfollow_character 本身只是单向指令（App→Scene），没有回路。
    this.eventBus.on("follow_character", (charId: string) => {
      const sprite = this.characterSprites.get(charId);
      if (sprite) this.cameraController.followCharacter(sprite);
      writeFollowedCharId(charId);
      this.eventBus.emit("followed_character_changed", charId);
    });
    this.eventBus.on("unfollow_character", () => {
      this.cameraController.stopFollowing();
      writeFollowedCharId(null);
      this.eventBus.emit("followed_character_changed", null);
    });
    this.eventBus.on("dev_advance_tick", () => {
      this.playbackController.devAdvanceTick();
    });
    this.eventBus.on("set_auto_play", (enabled: boolean) => {
      if (this.playbackController.getMode() === "replay") {
        this.playbackController.setReplayAutoPlay(enabled);
      } else {
        this.playbackController.setAutoPlay(enabled);
      }
    });
    this.eventBus.on("set_tick_interval", (intervalMs: number) => {
      this.playbackController.setTickIntervalMs(intervalMs);
    });
    this.eventBus.on("set_cycle_ticks", (cycleTicks: number) => {
      this.playbackController.setCycleTicks(cycleTicks);
    });
    // WX-UX-REQ-002：「跳到明早」批量推进后，HUD 用它把播放时钟对齐服务端权威时间
    //（seekTo 会更新 currentTime 并广播 time_update；角色位置另经 scene_sync_characters 快照刷新）。
    this.eventBus.on("seek_time", (time: { day: number; tick: number }) => {
      void this.playbackController.seekTo(time);
    });
    this.eventBus.on("start_replay", (timelineId: string) => {
      void this.playbackController.startReplay(timelineId);
    });
    this.eventBus.on("stop_replay", () => {
      this.playbackController.stopReplay();
    });
    this.eventBus.on("replay_ended", () => {
      void this.syncCharactersFromServer();
    });
    this.eventBus.on("set_replay_mode", (payload: { active: boolean }) => {
      this.isReplaying = payload.active;
    });
    this.eventBus.on("replay_init", (initFrame: any) => {
      this.handleReplayInit(initFrame);
    });
    const onTimeUpdate = (time: { day: number }) => {
      this.lastObservedDay = time.day;
    };
    const onSceneSyncCharacters = () => {
      void this.trackPlaybackAsync(this.handleSceneDayChange());
    };
    const onTickPlaybackStarted = () => {
      this.tickPlaybackActive = true;
      this.tickPlaybackEventsFlushed = false;
      if (this.playbackCompletionCheckTimer) {
        this.playbackCompletionCheckTimer.remove(false);
        this.playbackCompletionCheckTimer = null;
      }
    };
    const onTickPlaybackEventsFlushed = () => {
      this.tickPlaybackEventsFlushed = true;
      this.scheduleTickPlaybackCompletionCheck();
    };
    const onToggleWalkableOverlay = (visible: boolean) => {
      this.setWalkableOverlayVisible(visible);
    };
    const onToggleRegionBoundsOverlay = (visible: boolean) => {
      this.setRegionBoundsOverlayVisible(visible);
    };
    const onToggleMainAreaPointsOverlay = (visible: boolean) => {
      this.setMainAreaPointsOverlayVisible(visible);
    };
    const onToggleInteractiveObjectsOverlay = (visible: boolean) => {
      this.setInteractiveObjectsOverlayVisible(visible);
    };
    this.eventBus.on("toggle_debug_walkable_overlay", onToggleWalkableOverlay);
    this.eventBus.on("toggle_debug_region_bounds_overlay", onToggleRegionBoundsOverlay);
    this.eventBus.on("toggle_debug_main_area_points_overlay", onToggleMainAreaPointsOverlay);
    this.eventBus.on("toggle_debug_interactive_objects_overlay", onToggleInteractiveObjectsOverlay);
    this.eventBus.on("time_update", onTimeUpdate);
    this.eventBus.on("scene_sync_characters", onSceneSyncCharacters);
    this.eventBus.on("tick_playback_started", onTickPlaybackStarted);
    this.eventBus.on("tick_playback_events_flushed", onTickPlaybackEventsFlushed);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.eventBus.off("toggle_debug_walkable_overlay", onToggleWalkableOverlay);
      this.eventBus.off("toggle_debug_region_bounds_overlay", onToggleRegionBoundsOverlay);
      this.eventBus.off("toggle_debug_main_area_points_overlay", onToggleMainAreaPointsOverlay);
      this.eventBus.off("toggle_debug_interactive_objects_overlay", onToggleInteractiveObjectsOverlay);
      this.eventBus.off("time_update", onTimeUpdate);
      this.eventBus.off("scene_sync_characters", onSceneSyncCharacters);
      this.eventBus.off("tick_playback_started", onTickPlaybackStarted);
      this.eventBus.off("tick_playback_events_flushed", onTickPlaybackEventsFlushed);
    });

    this.initAsync();
  }

  private async initAsync() {
    try {
      const worldInfo = await apiClient.getWorldInfo();
      this.mapManager.setMainAreaPoints(worldInfo.mainAreaPoints || []);
      if (this.regionBoundsOverlay || this.mainAreaPointsOverlay || this.interactiveObjectsOverlay) {
        this.refreshDebugOverlays();
      }
    } catch (e) {
      console.warn("[WorldScene] Failed to load world navigation:", e);
    }

    try {
      await this.initCharacters();
      this.maybeReacquireControl();
      this.maybeReacquireFollow();
    } catch (e) {
      console.warn("[WorldScene] Failed to load characters:", e);
    }
    // 地图 + 角色已就绪（控制由 maybeReacquireControl 有界重试恢复）→ 撤掉切图过渡遮罩。
    (window as unknown as { __wxHideTravelOverlay?: () => void }).__wxHideTravelOverlay?.();

    try {
      await this.playbackController.initialize();
    } catch (e) {
      console.warn("[WorldScene] Failed to initialize playback:", e);
    }
    this.maybeRestoreAutoPlay();

    console.log("[WorldScene] Async init complete, sprites:", this.characterSprites.size);
  }

  // 切图重载后：若切图前正在自动播放，恢复自动播放（见 rememberAutoPlayForReload）。
  private maybeRestoreAutoPlay(): void {
    let shouldResume: boolean;
    try {
      shouldResume = consumeAutoPlayRestoreFlag(sessionStorage);
    } catch {
      return;
    }
    if (shouldResume) this.playbackController.resume();
  }

  private async initCharacters() {
    await this.syncCharactersFromServer();
  }

  private handleReplayInit(initFrame: { characters: { id: string; name: string; location: string; mainAreaPointId: string | null }[] }) {
    const displayMetrics = createCharacterDisplayMetrics(this.mapPixelWidth, this.mapPixelHeight);
    const zoom = this.cameras.main.zoom;
    const mainAreaOccupants = new Map<string, string[]>();

    for (const char of initFrame.characters) {
      if (char.location !== "main_area" || !char.mainAreaPointId) continue;
      const occupants = mainAreaOccupants.get(char.mainAreaPointId) ?? [];
      occupants.push(char.id);
      mainAreaOccupants.set(char.mainAreaPointId, occupants);
    }

    for (const [index, char] of initFrame.characters.entries()) {
      const charInfo: CharacterInfo = {
        id: char.id,
        name: char.name,
        role: "",
        nickname: "",
        location: char.location,
        mainAreaPointId: char.mainAreaPointId,
        emotion: "neutral",
        currentAction: null,
      };
      const pos = this.getCharacterPlacement(charInfo, mainAreaOccupants);
      let sprite = this.characterSprites.get(char.id);

      if (!sprite) {
        const color = getCharacterColor(index);
        sprite = new CharacterSprite(this, pos.x, pos.y, {
          characterId: char.id,
          name: char.name,
          color,
          displayMetrics,
        });
        sprite.enableClick((id) => this.onSpriteClick(id));
        this.entityLayer.add(sprite);
        this.characterSprites.set(char.id, sprite);
      }

      this.applyCharacterSnapshotToSprite(sprite, charInfo, pos, zoom);
    }
  }

  private async syncCharactersFromServer(): Promise<void> {
    const allCharacters = await apiClient.getCharacters();
    // 多地图：只渲染当前激活图的角色（按 mapId 作用域）。单图世界不过滤。
    const activeMapId = getActiveMapId();
    const characters = isMultiMap()
      ? allCharacters.filter((c) => (c.mapId ?? null) === activeMapId)
      : allCharacters;
    console.log("[WorldScene] Got characters:", characters.length);
    const zoom = this.cameras.main.zoom;
    const displayMetrics = createCharacterDisplayMetrics(this.mapPixelWidth, this.mapPixelHeight);
    const mainAreaOccupants = new Map<string, string[]>();
    const seenCharacterIds = new Set<string>();

    for (const char of characters) {
      if (char.location !== "main_area" || !char.mainAreaPointId) continue;
      const occupants = mainAreaOccupants.get(char.mainAreaPointId) ?? [];
      occupants.push(char.id);
      mainAreaOccupants.set(char.mainAreaPointId, occupants);
    }

    for (const [index, char] of characters.entries()) {
      seenCharacterIds.add(char.id);
      const pos = this.getCharacterPlacement(char, mainAreaOccupants);
      let sprite = this.characterSprites.get(char.id);

      if (!sprite) {
        const color = getCharacterColor(index);
        sprite = new CharacterSprite(this, pos.x, pos.y, {
          characterId: char.id,
          name: char.name,
          color,
          displayMetrics,
        });
        sprite.enableClick((id) => this.onSpriteClick(id));
        this.entityLayer.add(sprite);
        this.characterSprites.set(char.id, sprite);
      }

      this.applyCharacterSnapshotToSprite(sprite, char, pos, zoom);
    }

    for (const [charId, sprite] of Array.from(this.characterSprites.entries())) {
      if (seenCharacterIds.has(charId)) continue;
      sprite.destroy();
      this.characterSprites.delete(charId);
    }
  }

  private getCharacterPlacement(
    char: CharacterInfo,
    mainAreaOccupants: Map<string, string[]>,
  ): { x: number; y: number } {
    // 多图：服务端已有权威像素坐标（如穿行落点/被控角色位置）→ 直接用，确保落在门附近而非随机点。
    if (typeof char.x === "number" && typeof char.y === "number") {
      return { x: char.x, y: char.y };
    }
    return (
      (char.location === "main_area" && char.mainAreaPointId
        ? this.mapManager.getMainAreaPlacement(char.mainAreaPointId, char.id, {
            occupantIds: mainAreaOccupants.get(char.mainAreaPointId) ?? [char.id],
          })
        : null) ||
      this.mapManager.getRandomWalkablePointInLocation(char.location, {
        preferInset: this.mapManager.isPinnedLocation(char.location),
        // 按角色 id 播种确定性取点：无服务端 x,y 的角色每次回到**同一**可走格，
        // 这样穿行重载只移动被控角色，其余人保持各自位置（不集体重洗、不挤到门口）。
        seedKey: char.id,
      }) ||
      { x: 400, y: 300 }
    );
  }

  private applyCharacterSnapshotToSprite(
    sprite: CharacterSprite,
    char: CharacterInfo,
    pos: { x: number; y: number },
    zoom: number,
  ): void {
    // WX-UX-REQ-006：心情表情与位置/控制权无关，两个分支都同步。
    sprite.setEmotionIcon(emotionToEmoji(char.emotion));
    // WX-ACT-REQ-003（spec/028）：计划活动表情同样与位置/控制权无关，两个分支都同步。
    sprite.setActivityIcon(activityToEmoji(char.planActivityLabel));

    // 被控角色的位置由玩家本地掌控：sync / 回放绝不覆盖它，否则会把玩家拽回旧权威坐标 →
    // 表现为 WASD「卡 / 走不动 / 弹回」（尤其在时钟运行或场景同步时）。仅同步缩放与元数据。
    if (this.playerController?.controlledCharacterId === char.id) {
      sprite.currentLocationId = char.location;
      sprite.mainAreaPointId = char.mainAreaPointId ?? null;
      sprite.profileAnchor = char.anchor || null;
      sprite.syncOverlayZoom(zoom);
      return;
    }
    sprite.stopMoving();
    sprite.clearTransientUi();
    sprite.setPosition(pos.x, pos.y);
    sprite.currentLocationId = char.location;
    sprite.mainAreaPointId = char.mainAreaPointId ?? null;
    sprite.profileAnchor = char.anchor || null;
    sprite.setCurrentAction(char.currentAction);
    sprite.setActionIcon(actionToEmoji(char.currentAction));
    sprite.setActionLabel(null);
    sprite.setMovementAnchor({
      x: pos.x,
      y: pos.y,
      pinned: this.mapManager.isPinnedLocation(char.location) || !!char.anchor,
    });
    sprite.syncOverlayZoom(zoom);
  }

  private async handleSceneDayChange(): Promise<void> {
    this.clearDialoguePlayback();
    try {
      await this.syncCharactersFromServer();
    } catch (error) {
      console.warn("[WorldScene] Failed to sync characters after scene change:", error);
    }
  }

  private clearDialoguePlayback(): void {
    for (const lane of this.dialoguePlaybackLanes.values()) {
      lane.queue = [];
      lane.timer?.remove(false);
      lane.timer = null;
    }
    this.dialoguePlaybackLanes.clear();
    for (const sprite of this.characterSprites.values()) {
      sprite.stopMoving();
      sprite.clearTransientUi();
    }
    this.scheduleTickPlaybackCompletionCheck();
  }

  private handleSimEvent(event: SimulationEvent) {
    switch (event.type) {
      case "movement": {
        // 玩家正操控该角色时，忽略其回放/模拟移动事件——位置由 WASD 本地掌控，防被拽走（卡/弹回）。
        if (event.actorId && this.playerController?.controlledCharacterId === event.actorId) break;
        const destination = event.data?.to ?? event.data?.toLocation ?? event.location;
        if (event.actorId && destination) {
          const sprite = this.characterSprites.get(event.actorId);
          sprite?.setCurrentAction(null);
          sprite?.setActionIcon("");
          sprite?.setActionLabel(null);
          const pointId =
            typeof event.data?.toPointId === "string" ? event.data.toPointId : null;
          void this.trackPlaybackAsync(
            this.characterMovement.moveToLocation(event.actorId, destination, {
              force: true,
              mainAreaPointId: pointId,
            }),
          );
          this.maybeShowActionMonologue(event);
        }
        break;
      }

      case "action_start": {
        const sprite = this.characterSprites.get(event.actorId!);
        const actionId = event.data?.action ?? event.data?.interactionId ?? event.data?.actionType ?? null;
        if (sprite) {
          sprite.setCurrentAction(actionId);
          sprite.setActionIcon(actionToEmoji(actionId));
          const actionType = event.data?.actionType;
          if (actionType === "interact_object") {
            sprite.setActionLabel(event.data?.interactionName || actionToEmoji(actionId) || null);
          } else {
            sprite.setActionLabel(null);
          }
        }
        const objectId = event.data?.objectId ?? event.targetId;
        if (objectId && event.actorId && event.data?.actionType === "interact_object") {
          void this.trackPlaybackAsync(
            this.characterMovement.moveToObject(event.actorId, objectId),
          );
        }
        this.maybeShowActionMonologue(event);
        break;
      }

      case "action_end": {
        const sprite = this.characterSprites.get(event.actorId!);
        if (sprite) {
          sprite.setCurrentAction(null);
          sprite.setActionIcon("");
          sprite.setActionLabel(null);
        }
        break;
      }

      case "dialogue":
        this.dialogueEventChain = this.trackPlaybackAsync(
          this.dialogueEventChain
            .then(() => this.handleDialogue(event))
            .catch((error) => {
              console.warn("[WorldScene] Failed to handle dialogue event:", error);
            }),
        );
        break;

      case "event_triggered":
        this.eventBus.emit("global_event", event);
        break;
    }

    this.eventBus.emit("sim_event", event);
  }

  private async handleDialogue(event: SimulationEvent) {
    const dialogue = event.data as DialogueEventData;
    if (!dialogue) return;

    if (dialogue.participants?.length === 2) {
      const [idA, idB] = dialogue.participants;
      const spriteA = this.characterSprites.get(idA);
      const spriteB = this.characterSprites.get(idB);
      if (dialogue.phase === "complete") {
        this.setDialogueActionState(dialogue.participants, "post_dialogue");
      } else {
        this.setDialogueActionState(dialogue.participants, "in_conversation");
      }
      if (spriteA && spriteB) {
        if (dialogue.phase === "turn" && dialogue.turnIndexStart === 0) {
          await this.reconcileDialogueParticipantLocations(
            dialogue.participants,
            event.location,
          );
          const runtimePatch = await this.characterMovement.approachForDialogue(idA, idB);
          if (runtimePatch?.mainAreaPointId && !this.isReplaying) {
            void apiClient.patchCharacterRuntimeState(idA, runtimePatch).catch((error) => {
              console.warn("[WorldScene] Failed to persist dialogue landing point:", error);
            });
          }
        } else {
          spriteA.faceTowards(spriteB.x, spriteB.y);
          spriteB.faceTowards(spriteA.x, spriteA.y);
        }
      }
    }

    this.eventBus.emit("dialogue", event);

    if (dialogue.phase === "turn" && dialogue.turns?.length) {
      const laneKey = this.getDialogueLaneKey(dialogue);
      const lane = this.getOrCreateDialoguePlaybackLane(laneKey);
      dialogue.turns.forEach((turn) => {
        lane.queue.push({
          speaker: turn.speaker,
          content: turn.content,
          innerMonologue: turn.innerMonologue,
          participants: dialogue.participants,
        });
      });
      this.playNextDialogueTurn(laneKey);
    } else if (dialogue.phase === "complete" && dialogue.participants?.length) {
      this.pendingDialogueCleanupTimers += 1;
      this.time.delayedCall(1200, () => {
        for (const participantId of dialogue.participants || []) {
          const sprite = this.characterSprites.get(participantId);
          if (!sprite || sprite.currentAction !== "post_dialogue") continue;
          sprite.setCurrentAction(null);
          sprite.setActionIcon("");
        }
        this.pendingDialogueCleanupTimers = Math.max(0, this.pendingDialogueCleanupTimers - 1);
        this.scheduleTickPlaybackCompletionCheck();
      });
      // WX-UX-REQ-006：对话是情绪的主要变动源——会话收尾后刷新一次心情表情
      //（快照同步只在开场/日切发生，不刷新的话名牌表情会滞后一整天）。只读、不阻塞播放。
      void this.refreshEmotionIcons();
    }
  }

  /**
   * WX-UX-REQ-006：从权威 /api/characters 拉一次 emotion 并更新所有精灵的心情表情。
   * WX-ACT-REQ-003（spec/028）：同一次拉取顺带刷新计划活动表情——对话收尾正是
   * planActivityLabel 从 null 恢复为当前计划段文案的时机，不刷新则名牌图标滞后到下次快照。
   */
  private async refreshEmotionIcons(): Promise<void> {
    try {
      const characters = await apiClient.getCharacters();
      for (const char of characters) {
        const sprite = this.characterSprites.get(char.id);
        sprite?.setEmotionIcon(emotionToEmoji(char.emotion));
        sprite?.setActivityIcon(activityToEmoji(char.planActivityLabel));
      }
    } catch (error) {
      console.warn("[WorldScene] Failed to refresh emotion icons:", error);
    }
  }

  private async reconcileDialogueParticipantLocations(
    participantIds: string[],
    locationId?: string,
  ): Promise<void> {
    if (!locationId) return;

    await Promise.all(
      participantIds.map(async (participantId) => {
        const sprite = this.characterSprites.get(participantId);
        if (!sprite || sprite.currentLocationId === locationId) return;

        await this.characterMovement.moveToLocation(participantId, locationId, {
          force: true,
        });
      }),
    );
  }

  private setDialogueActionState(participantIds: string[], action: string | null) {
    for (const participantId of participantIds) {
      const sprite = this.characterSprites.get(participantId);
      if (!sprite) continue;
      sprite.setCurrentAction(action);
      sprite.setActionIcon(actionToEmoji(action));
      sprite.setActionLabel(null);
    }
  }

  private getDialogueLaneKey(dialogue: DialogueEventData): string {
    if (dialogue.conversationId) {
      return dialogue.conversationId;
    }
    return [...(dialogue.participants ?? [])].sort().join("__");
  }

  private getOrCreateDialoguePlaybackLane(laneKey: string): DialoguePlaybackLane {
    let lane = this.dialoguePlaybackLanes.get(laneKey);
    if (!lane) {
      lane = { queue: [], timer: null };
      this.dialoguePlaybackLanes.set(laneKey, lane);
    }
    return lane;
  }

  private playNextDialogueTurn(laneKey: string) {
    const lane = this.dialoguePlaybackLanes.get(laneKey);
    if (!lane) {
      this.scheduleTickPlaybackCompletionCheck();
      return;
    }
    if (lane.timer || lane.queue.length === 0) {
      if (!lane.timer && lane.queue.length === 0) {
        this.dialoguePlaybackLanes.delete(laneKey);
        this.scheduleTickPlaybackCompletionCheck();
      }
      return;
    }

    // WX-UX-REQ-005：同屏气泡并发上限——达到上限时本轮延后（不出队、不丢弃），
    // 短延时后重新检查，避免多组对话同时刷屏。
    const visibleCount = countVisibleBubbles(this.characterSprites.values());
    if (shouldDeferDialogueTurn(visibleCount)) {
      lane.timer = this.time.delayedCall(DIALOGUE_BUBBLE_CAP_RETRY_MS, () => {
        lane.timer = null;
        this.playNextDialogueTurn(laneKey);
      });
      return;
    }

    const nextTurn = lane.queue.shift();
    if (!nextTurn) {
      this.dialoguePlaybackLanes.delete(laneKey);
      this.scheduleTickPlaybackCompletionCheck();
      return;
    }

    const bubbleDuration = FRONTEND_DIALOGUE_BUBBLE_MS;
    const playbackDuration =
      bubbleDuration + (nextTurn.innerMonologue ? FRONTEND_DIALOGUE_INNER_MONOLOGUE_TAIL_MS : 0);

    if (nextTurn.participants?.length === 2) {
      const [idA, idB] = nextTurn.participants;
      const spriteA = this.characterSprites.get(idA);
      const spriteB = this.characterSprites.get(idB);
      if (spriteA && spriteB) {
        spriteA.faceTowards(spriteB.x, spriteB.y);
        spriteB.faceTowards(spriteA.x, spriteA.y);
      }
    }

    const sprite = this.characterSprites.get(nextTurn.speaker);
    if (sprite) {
      sprite.showBubble(nextTurn.content, bubbleDuration, {}, nextTurn.innerMonologue);
    }

    lane.timer = this.time.delayedCall(
      playbackDuration,
      () => {
        lane.timer = null;
        if (lane.queue.length === 0) {
          this.dialoguePlaybackLanes.delete(laneKey);
        }
        this.playNextDialogueTurn(laneKey);
      },
    );
  }

  // 单击 → 出现人物面板（即时选中）；双击 → 切换控制（并取消待确认的单击对话）。
  private onSpriteClick(id: string): void {
    // 单击立即选中：App 监听 character_clicked 弹出人物面板（双击时也无妨，随后切换控制）。
    this.eventBus.emit("character_clicked", id);

    const now = performance.now();
    const prev = this.lastCharacterClickAt.get(id) ?? 0;
    if (now - prev <= CHARACTER_DOUBLE_CLICK_MS) {
      // 双击：取消待确认的单击动作，切换控制。
      this.lastCharacterClickAt.set(id, 0);
      const pending = this.characterClickTimers.get(id);
      if (pending) {
        pending.remove(false);
        this.characterClickTimers.delete(id);
      }
      this.toggleControlByDoubleClick(id);
      return;
    }

    this.lastCharacterClickAt.set(id, now);
    const existing = this.characterClickTimers.get(id);
    if (existing) existing.remove(false);
    const timer = this.time.delayedCall(CHARACTER_DOUBLE_CLICK_MS, () => {
      this.characterClickTimers.delete(id);
      this.onConfirmedSingleClick(id);
    });
    this.characterClickTimers.set(id, timer);
  }

  // 双击切换控制：未控制该角色 → 接管；正控制它 → 释放。
  private toggleControlByDoubleClick(id: string): void {
    const controlled = this.playerController?.controlledCharacterId ?? null;
    if (controlled === id) {
      this.eventBus.emit("control_release");
    } else {
      this.eventBus.emit("control_take", id);
    }
  }

  // Phase 3（UI 重设计）：确认单击不再自动发起对话。单击只用于"选中"（character_clicked 已在
  // onSpriteClick 即时发出）；玩家主动对话改由 React 的 F 互动驱动（request_player_dialogue →
  // initiatePlayerDialogue）。保留确认计时仅为与双击接管区分。WX-MOVE-REQ-006 行为不变，仅换触发器。
  private onConfirmedSingleClick(_id: string): void {
    /* no-op: selection happens on click; player dialogue is now F-driven */
  }

  private async initiatePlayerDialogue(initiatorId: string, targetId: string): Promise<void> {
    try {
      const result = await apiClient.playerDialogue(initiatorId, targetId);
      for (const ev of result.events) {
        this.handleSimEvent(ev as SimulationEvent);
      }
      // 回发结果：React 解锁请求、进入对话态（成功）或提示失败。仍是单一对话数据源（经上面
      // handleSimEvent → emit dialogue），React 不直接调用 API，故不会重复打开对话。
      // 自由多轮：会话保持开启等待玩家输入，直到 end → player_dialogue_closed 才收尾（见 provider）。
      this.eventBus.emit("player_dialogue_result", {
        ok: true,
        targetId,
        conversationId: result.conversationId,
      });
    } catch (e) {
      console.warn("[WorldScene] player dialogue failed:", e);
      this.eventBus.emit("player_dialogue_result", {
        ok: false,
        targetId,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  // 玩家在进行中的会话里说一句：续接玩家原文轮 + NPC 回话轮，作为 dialogue 事件流式追加。
  // 失败（会话过期等）→ 发 player_dialogue_result {ok:false,code} 供 React 优雅关闭。
  private async sayInPlayerDialogue(
    conversationId: string,
    characterId: string,
    message: string,
  ): Promise<void> {
    try {
      const res = await apiClient.playerDialogueSay(conversationId, characterId, message);
      if (!res.ok) {
        this.eventBus.emit("player_dialogue_result", {
          ok: false,
          conversationId,
          code: res.code ?? "dialogue_expired",
        });
        return;
      }
      for (const ev of res.events ?? []) {
        this.handleSimEvent(ev as SimulationEvent);
      }
    } catch (e) {
      console.warn("[WorldScene] player dialogue say failed:", e);
      this.eventBus.emit("player_dialogue_result", {
        ok: false,
        conversationId,
        code: "network_error",
      });
    }
  }

  // 收尾一次玩家对话：服务端写记忆 + 删会话；无论成败都回发 player_dialogue_closed 解冻收尾。
  private async endPlayerDialogue(conversationId: string): Promise<void> {
    try {
      await apiClient.playerDialogueEnd(conversationId);
    } catch (e) {
      console.warn("[WorldScene] player dialogue end failed:", e);
    } finally {
      this.eventBus.emit("player_dialogue_closed", { conversationId });
    }
  }

  private maybeShowActionMonologue(event: SimulationEvent): void {
    const monologue = event.innerMonologue;
    if (!monologue || !event.actorId) return;
    const sprite = this.characterSprites.get(event.actorId);
    if (!sprite) return;
    sprite.showMonologue(monologue);
  }

  private trackPlaybackAsync<T>(promise: Promise<T>): Promise<T> {
    if (!this.tickPlaybackActive) return promise;
    this.pendingPlaybackAsyncOps += 1;
    return promise.finally(() => {
      this.pendingPlaybackAsyncOps = Math.max(0, this.pendingPlaybackAsyncOps - 1);
      this.scheduleTickPlaybackCompletionCheck();
    });
  }

  private scheduleTickPlaybackCompletionCheck(delayMs = 0): void {
    if (!this.tickPlaybackActive) return;
    if (this.playbackCompletionCheckTimer) return;
    this.playbackCompletionCheckTimer = this.time.delayedCall(delayMs, () => {
      this.playbackCompletionCheckTimer = null;
      this.maybeCompleteTickPlayback();
    });
  }

  private maybeCompleteTickPlayback(): void {
    if (!this.tickPlaybackActive || !this.tickPlaybackEventsFlushed) return;
    if (this.pendingPlaybackAsyncOps > 0) return;
    if (this.pendingDialogueCleanupTimers > 0) return;
    if (this.hasPendingDialoguePlayback()) return;

    this.tickPlaybackActive = false;
    this.tickPlaybackEventsFlushed = false;
    this.eventBus.emit("tick_playback_complete");
  }

  private hasPendingDialoguePlayback(): boolean {
    for (const lane of this.dialoguePlaybackLanes.values()) {
      if (lane.timer || lane.queue.length > 0) {
        return true;
      }
    }
    return false;
  }

  private setWalkableOverlayVisible(visible: boolean): void {
    if (visible && !this.walkableOverlay) {
      this.walkableOverlay = this.buildWalkableOverlay();
    }
    this.walkableOverlay?.setVisible(visible);
  }

  private setRegionBoundsOverlayVisible(visible: boolean): void {
    if (visible && !this.regionBoundsOverlay) {
      this.regionBoundsOverlay = this.buildRegionBoundsOverlay();
    }
    this.regionBoundsOverlay?.setVisible(visible);
  }

  private setMainAreaPointsOverlayVisible(visible: boolean): void {
    if (visible && !this.mainAreaPointsOverlay) {
      this.mainAreaPointsOverlay = this.buildMainAreaPointsOverlay();
    }
    this.mainAreaPointsOverlay?.setVisible(visible);
  }

  private setInteractiveObjectsOverlayVisible(visible: boolean): void {
    if (visible && !this.interactiveObjectsOverlay) {
      this.interactiveObjectsOverlay = this.buildInteractiveObjectsOverlay();
    }
    this.interactiveObjectsOverlay?.setVisible(visible);
  }

  private refreshDebugOverlays(): void {
    const regionBoundsVisible = this.regionBoundsOverlay?.visible ?? false;
    const mainAreaPointsVisible = this.mainAreaPointsOverlay?.visible ?? false;
    const interactiveObjectsVisible = this.interactiveObjectsOverlay?.visible ?? false;

    this.regionBoundsOverlay?.destroy(true);
    this.regionBoundsOverlay = null;
    this.mainAreaPointsOverlay?.destroy();
    this.mainAreaPointsOverlay = null;
    this.interactiveObjectsOverlay?.destroy(true);
    this.interactiveObjectsOverlay = null;

    if (regionBoundsVisible) {
      this.regionBoundsOverlay = this.buildRegionBoundsOverlay();
      this.regionBoundsOverlay.setVisible(true);
    }
    if (mainAreaPointsVisible) {
      this.mainAreaPointsOverlay = this.buildMainAreaPointsOverlay();
      this.mainAreaPointsOverlay.setVisible(true);
    }
    if (interactiveObjectsVisible) {
      this.interactiveObjectsOverlay = this.buildInteractiveObjectsOverlay();
      this.interactiveObjectsOverlay.setVisible(true);
    }
  }

  private buildWalkableOverlay(): Phaser.GameObjects.Graphics {
    const graphics = this.add.graphics();
    graphics.setDepth(4);
    graphics.fillStyle(0x4da3ff, 0.22);
    graphics.lineStyle(1, 0x7db8ff, 0.16);

    const tileSize = this.mapManager.tileSize;
    for (let gy = 0; gy < this.mapManager.gridHeight; gy++) {
      let runStart: number | null = null;
      for (let gx = 0; gx <= this.mapManager.gridWidth; gx++) {
        const walkable = gx < this.mapManager.gridWidth && this.mapManager.isWalkable(gx, gy);
        if (walkable) {
          if (runStart == null) runStart = gx;
          continue;
        }
        if (runStart == null) continue;

        const width = (gx - runStart) * tileSize;
        const x = runStart * tileSize;
        const y = gy * tileSize;
        graphics.fillRect(x, y, width, tileSize);
        graphics.strokeRect(x, y, width, tileSize);
        runStart = null;
      }
    }

    return graphics;
  }

  private buildRegionBoundsOverlay(): Phaser.GameObjects.Container {
    const container = this.add.container(0, 0);
    container.setDepth(16);

    const boxes = this.add.graphics();
    boxes.lineStyle(2, 0xffd166, 0.95);
    boxes.fillStyle(0xffd166, 0.08);
    container.add(boxes);

    for (const location of this.mapManager.getVisibleLocations()) {
      boxes.fillRect(location.x, location.y, location.width, location.height);
      boxes.strokeRect(location.x, location.y, location.width, location.height);

      const label = this.add.text(
        location.x + 6,
        Math.max(6, location.y - 22),
        location.name || location.id,
        {
          fontSize: "14px",
          fontFamily: "'PingFang SC', 'Microsoft YaHei', sans-serif",
          color: "#ffe7a8",
          backgroundColor: "rgba(0, 0, 0, 0.65)",
          padding: { left: 6, right: 6, top: 3, bottom: 3 },
          stroke: "#000000",
          strokeThickness: 2,
        },
      );
      label.setDepth(17);
      container.add(label);
    }

    return container;
  }

  private buildMainAreaPointsOverlay(): Phaser.GameObjects.Graphics {
    const pointMarkers = this.add.graphics();
    pointMarkers.setDepth(16);
    pointMarkers.lineStyle(2, 0xffffff, 0.92);
    pointMarkers.fillStyle(0x4da3ff, 0.95);

    for (const point of this.mapManager.getMainAreaPoints()) {
      pointMarkers.fillCircle(point.x, point.y, 6);
      pointMarkers.strokeCircle(point.x, point.y, 6);
      pointMarkers.fillStyle(0xe8f4ff, 0.95);
      pointMarkers.fillCircle(point.x, point.y, 2);
      pointMarkers.fillStyle(0x4da3ff, 0.95);
    }

    return pointMarkers;
  }

  private setupInteractiveObjectHover() {
    this.interactiveHoverGraphics = this.add.graphics();
    this.interactiveHoverGraphics.setDepth(15);
    
    this.interactiveHoverLabelContainer = this.add.container(0, 0);
    this.interactiveHoverLabelContainer.setDepth(16);
    this.interactiveHoverLabelContainer.setVisible(false);

    this.interactiveHoverLabelBg = this.add.graphics();
    this.interactiveHoverLabelText = this.add.text(0, 0, "", {
      fontSize: "18px",
      fontFamily: "'PingFang SC', 'Microsoft YaHei', 'Noto Sans SC', sans-serif",
      color: "#ffffff",
      stroke: "#000000",
      strokeThickness: 2,
    });
    
    this.interactiveHoverLabelContainer.add([this.interactiveHoverLabelBg, this.interactiveHoverLabelText]);

    let currentHoveredObjectId: string | null = null;

    for (const object of this.mapManager.getInteractiveObjects()) {
      const zone = this.add.zone(object.x, object.y, object.width, object.height);
      zone.setOrigin(0, 0);
      zone.setInteractive();
      
      zone.on("pointerover", () => {
        if (!this.interactiveHoverGraphics || !this.interactiveHoverLabelContainer || !this.interactiveHoverLabelBg || !this.interactiveHoverLabelText) return;
        
        currentHoveredObjectId = object.objectId;

        // Draw highlight
        this.interactiveHoverGraphics.clear();
        this.interactiveHoverGraphics.lineStyle(2, 0xffffff, 0.8);
        this.interactiveHoverGraphics.fillStyle(0xffffff, 0.15);
        
        // Use a rounded rectangle for a slightly softer look
        this.interactiveHoverGraphics.fillRoundedRect(object.x, object.y, object.width, object.height, 4);
        this.interactiveHoverGraphics.strokeRoundedRect(object.x, object.y, object.width, object.height, 4);
        
        // Show label
        this.interactiveHoverLabelText.setText(object.name || object.objectId);
        
        // Measure text bounds to draw a nice rounded background
        const textWidth = this.interactiveHoverLabelText.width;
        const textHeight = this.interactiveHoverLabelText.height;
        const bgPaddingX = 12;
        const bgPaddingY = 8;
        
        this.interactiveHoverLabelBg.clear();
        this.interactiveHoverLabelBg.fillStyle(0x000000, 0.75);
        this.interactiveHoverLabelBg.fillRoundedRect(
          -bgPaddingX, 
          -bgPaddingY, 
          textWidth + bgPaddingX * 2, 
          textHeight + bgPaddingY * 2, 
          6 // border radius
        );
        
        // Position text inside container
        this.interactiveHoverLabelText.setPosition(0, 0);
        
        // Position the whole container
        const containerX = object.x + object.width / 2 - textWidth / 2;
        const containerY = Math.max(10 + bgPaddingY, object.y - textHeight - bgPaddingY - 4);
        
        this.interactiveHoverLabelContainer.setPosition(containerX, containerY);
        this.interactiveHoverLabelContainer.setVisible(true);
      });
      
      zone.on("pointerout", () => {
        if (currentHoveredObjectId === object.objectId) {
          if (!this.interactiveHoverGraphics || !this.interactiveHoverLabelContainer) return;
          this.interactiveHoverGraphics.clear();
          this.interactiveHoverLabelContainer.setVisible(false);
          currentHoveredObjectId = null;
        }
      });
    }
  }

  private buildInteractiveObjectsOverlay(): Phaser.GameObjects.Container {
    const container = this.add.container(0, 0);
    container.setDepth(16);

    const boxes = this.add.graphics();
    boxes.lineStyle(2, 0x55efc4, 0.95);
    boxes.fillStyle(0x55efc4, 0.1);
    container.add(boxes);

    for (const object of this.mapManager.getInteractiveObjects()) {
      boxes.fillRect(object.x, object.y, object.width, object.height);
      boxes.strokeRect(object.x, object.y, object.width, object.height);

      const label = this.add.text(
        object.x + 6,
        Math.max(6, object.y - 22),
        object.name || object.objectId,
        {
          fontSize: "14px",
          fontFamily: "'PingFang SC', 'Microsoft YaHei', sans-serif",
          color: "#c8fff0",
          backgroundColor: "rgba(0, 0, 0, 0.65)",
          padding: { left: 6, right: 6, top: 3, bottom: 3 },
          stroke: "#000000",
          strokeThickness: 2,
        },
      );
      label.setDepth(17);
      container.add(label);
    }

    return container;
  }

  /**
   * 只读 e2e 调试钩子（不参与权威状态；与 PlayerController 的 `__WX_CONTROL__` 同源思路）。
   * 暴露角色的世界/屏幕坐标 + 可走查询，供 Playwright 精确点击**真实精灵**——
   * 仍走既有 pointer→sprite→`character_clicked` 路径（不绕过任何权威逻辑）。
   * 屏幕坐标公式与 CharacterSprite.updateDomLabelPosition 完全一致。
   */
  private exposeE2eSceneHook(): void {
    if (typeof window === "undefined") return;
    (window as unknown as { __WX_SCENE__?: unknown }).__WX_SCENE__ = {
      getCharacters: () => {
        const cam = this.cameras.main;
        const wv = cam.worldView;
        // 画布相对视口的偏移（#game-root 顶部留出顶栏高度），令返回坐标为**页面/视口坐标**，
        // Playwright 可直接据此点击，无需再做偏移换算。
        const rect = this.game.canvas?.getBoundingClientRect();
        const offX = rect?.left ?? 0;
        const offY = rect?.top ?? 0;
        return Array.from(this.characterSprites.values()).map((s) => {
          const screenX = (s.x - wv.x) * cam.zoom + cam.x + offX;
          const screenY = (s.y - wv.y) * cam.zoom + cam.y + offY;
          // 点击点取**身体中心**（脚底上移约 0.4 体高），比点脚底更稳地命中精灵 hit-area。
          const clickY = screenY - s.getWorldBodyHeight() * 0.4 * cam.zoom;
          return {
            id: s.characterId,
            name: s.characterName,
            worldX: s.x,
            worldY: s.y,
            screenX,
            screenY,
            clickX: screenX,
            clickY,
          };
        });
      },
      isWalkableWorld: (x: number, y: number) => {
        const grid = this.mapManager.pixelToGrid(x, y);
        return this.mapManager.isWalkable(grid.gx, grid.gy);
      },
      controlledId: () => this.playerController?.controlledCharacterId ?? null,
      cameraScroll: () => ({
        x: this.cameras.main.scrollX,
        y: this.cameras.main.scrollY,
      }),
      controlledWalking: () => {
        const id = this.playerController?.controlledCharacterId;
        if (!id) return false;
        return this.characterSprites.get(id)?.isWalkAnimating() ?? false;
      },
      controlledSprinting: () => this.playerController?.sprinting ?? false,
      // 按 id 接管（走既有 control_take→takeControl 路径），供多图 e2e 规避随机落点的像素点选。
      controlById: (id: string) => {
        this.eventBus.emit("control_take", id);
      },
      // 选中某角色（走既有 character_clicked 路径），供经济 e2e 打开其商铺面板。
      selectCharacter: (id: string) => {
        this.eventBus.emit("character_clicked", id);
      },
    };
  }

  // 渲染当前图的边缘门（出边 portal 处的可点击门 + 标签）。WX-MAP-REQ-005。
  private renderMapDoors(): void {
    this.mapDoors = [];
    if (!isMultiMap()) return;
    for (const edge of outgoingEdges()) {
      if (!edge.fromPortal) continue;
      const { x, y } = edge.fromPortal;
      const name = edge.name || `前往 ${edge.toMapId}`;
      this.mapDoors.push({ toMapId: edge.toMapId, x, y, name });

      const size = 40;
      const door = this.add
        .rectangle(x, y, size, size, 0xffe066, 0.55)
        .setStrokeStyle(3, 0x8a6d00, 1);
      door.setDepth(20);
      door.setInteractive({ useHandCursor: true });
      door.on("pointerdown", () => {
        void this.travelToMap(edge.toMapId);
      });
      this.add
        .text(x, y - size, name, {
          fontSize: "16px",
          color: "#fff8d0",
          backgroundColor: "rgba(0,0,0,0.6)",
          padding: { left: 6, right: 6, top: 2, bottom: 2 },
          fontFamily: "'PingFang SC', 'Microsoft YaHei', sans-serif",
        })
        .setOrigin(0.5, 1)
        .setDepth(21);
    }
  }

  // 切图=整页重载会重建 PlaybackController（autoPlay 默认 false）：若切图前正在自动播放，
  // 记下来，重载后 initAsync 里读回并 resume()，避免"切换之后场景暂停时间"。
  private rememberAutoPlayForReload(): void {
    try {
      persistAutoPlayFlag(this.playbackController.getAutoPlay(), sessionStorage);
    } catch { /* sessionStorage 不可用 → 忽略，重载后维持默认暂停 */ }
  }

  // 被控角色穿行到另一张图：经 /api/travel 落库 → 切换激活图 → 重建场景。
  private async travelToMap(toMapId: string): Promise<void> {
    if (this.traveling) return;
    const controlled = this.playerController?.controlledCharacterId;
    if (!controlled) {
      // 旁观模式（未附身）：自由直接切换激活图视图——不经 /api/travel、不移动任何角色。
      // 附身时穿门=角色走门（受控）；未附身=纯换图浏览（玩家预期可随便切）。
      if (!toMapId || toMapId === getActiveMapId()) return;
      this.traveling = true;
      setActiveMapId(toMapId);
      this.eventBus.emit("map_changed", { mapId: toMapId });
      try {
        sessionStorage.setItem("wx_travel_overlay", "1"); // 切图遮罩：跨整页重载盖住空窗。
        sessionStorage.removeItem("wx_recontrol"); // 旁观无被控角色，确保不残留旧重控标记。
        this.rememberAutoPlayForReload();
      } catch { /* sessionStorage 不可用 → 忽略 */ }
      (window as unknown as { __wxShowTravelOverlay?: () => void }).__wxShowTravelOverlay?.();
      if (typeof window !== "undefined") window.location.reload();
      return;
    }
    this.traveling = true;
    try {
      await apiClient.travel(controlled, toMapId, true);
    } catch (e) {
      console.warn("[WorldScene] travel failed:", e);
      this.traveling = false;
      return;
    }
    setActiveMapId(toMapId);
    this.eventBus.emit("map_changed", { mapId: toMapId });
    // 记住穿行的角色 → 重载后在目标图自动重新接管（保持"边走边控"，落点即门附近）。
    try {
      sessionStorage.setItem("wx_recontrol", controlled);
      sessionStorage.setItem("wx_travel_overlay", "1"); // 切图过渡遮罩：跨整页重载存活，加载好再撤。
      this.rememberAutoPlayForReload();
    } catch {
      // sessionStorage 不可用时忽略：重载后需手动再接管。
    }
    // 立刻盖上「切换中…」遮罩（重载前先显示，重载后由 index.html 内联脚本据标记继续显示）。
    (window as unknown as { __wxShowTravelOverlay?: () => void }).__wxShowTravelOverlay?.();
    // 整页重载重建场景：按新 mapId 重新加载背景/碰撞/角色。
    // 用整页重载（而非 Phaser 场景重启）以避免共享 EventBus 上的监听器在重启间累积泄漏。
    if (typeof window !== "undefined") {
      window.location.reload();
    }
  }

  // 穿行重载后：若有待重控角色，自动重新接管。WX-MOVE-REQ：穿门后 WASD 必须恢复操控。
  // 关键修复：被控角色精灵可能在本次 sync 时尚未就绪（服务端 travel 写入可见性 / 回放帧延迟）。
  // 旧实现「此刻找不到精灵 → 永久放弃接管」会导致穿门后 WASD 失灵（须手动再附身）。
  // 现改为**有界轮询重试**：直到精灵出现再接管；接管成功时刷新到达冷却 + 压制落点门，避免反向弹回。
  private maybeReacquireControl(): void {
    let id: string | null = null;
    try {
      id = sessionStorage.getItem("wx_recontrol");
      if (id) sessionStorage.removeItem("wx_recontrol");
    } catch {
      id = null;
    }
    if (!id) return;
    const targetId = id;
    // 先进入到达冷却（即便接管尚未完成，也避免误触发）。
    this.doorCooldownUntil = performance.now() + 1500;

    const tryAcquire = (attemptsLeft: number): void => {
      const sprite = this.characterSprites.get(targetId);
      if (sprite) {
        // 接管成功：刷新到达冷却（从恢复操控时刻起算）+ 压制落点附近的门（先走出释放半径才重新可触发）。
        this.doorCooldownUntil = performance.now() + 1500;
        for (const door of this.mapDoors) {
          if (Phaser.Math.Distance.Between(sprite.x, sprite.y, door.x, door.y) <= DOOR_RELEASE_RADIUS) {
            this.suppressedDoorKeys.add(this.doorKey(door));
          }
        }
        this.eventBus.emit("control_take", targetId);
        return;
      }
      if (attemptsLeft <= 0) {
        console.warn("[WorldScene] reacquire control: sprite not ready for", targetId);
        return;
      }
      // 精灵尚未由角色同步 / 回放帧创建 → 150ms 后重试（最多 ~3s），保证穿门后自动恢复操控。
      this.time.delayedCall(150, () => tryAcquire(attemptsLeft - 1));
    };
    tryAcquire(20);
  }

  // WX-UX-REQ-007：重载后恢复跟拍（镜像 maybeReacquireControl 的有界重试，
  // 因为角色精灵可能在本次 sync 完成前尚未就绪）。读取一次即视为已消费，
  // 不清除 sessionStorage 记录本身——跟拍是持续意图，直到用户主动取消/Esc 才清除
  // （区别于 wx_recontrol 的一次性重控）。
  private maybeReacquireFollow(): void {
    const followedId = readFollowedCharId();
    if (!followedId) return;

    const tryFollow = (attemptsLeft: number): void => {
      const sprite = this.characterSprites.get(followedId);
      if (sprite) {
        this.cameraController.followCharacter(sprite);
        this.eventBus.emit("followed_character_changed", followedId);
        return;
      }
      if (attemptsLeft <= 0) {
        // 角色不在当前激活图快照里（可能已换到别的图，或已离线）——不视为错误，
        // 保留 sessionStorage 记录：后续 syncCharactersFromServer 快照若发现该角色
        // 出现在别的图，由 App.tsx 的跨图检测（shouldSwitchMapForFollow）接手换图。
        return;
      }
      this.time.delayedCall(150, () => tryFollow(attemptsLeft - 1));
    };
    tryFollow(20);
  }

  private doorKey(door: { toMapId: string; x: number; y: number }): string {
    return `${door.toMapId}:${door.x}:${door.y}`;
  }

  // update 子系统异常限流日志(每来源 ≤1 条/2s;不静默吞——CLAUDE.md 红线,打完整堆栈供定位)。
  private updateErrorLastLogAt: Map<string, number> = new Map();
  private guardedUpdate(source: string, fn: () => void): void {
    try {
      fn();
    } catch (err) {
      const now = performance.now();
      const last = this.updateErrorLastLogAt.get(source) ?? 0;
      if (now - last > 2000) {
        this.updateErrorLastLogAt.set(source, now);
        console.error(`[WorldScene] update 子系统异常(${source})——已隔离,不影响玩家移动:`, err);
      }
    }
  }

  update(_time: number, delta: number) {
    // 各子系统隔离运行:任何一个抛异常都不得中断整个 update(否则 playerController.update
    // 永远执行不到 → WASD 完全失灵而点击寻路(tween 驱动)仍正常——正是"附身后卡死"的形态)。
    this.guardedUpdate("camera", () => this.cameraController?.update());
    this.guardedUpdate("pathfinder", () => this.pathfinder?.update());
    // 对话期间冻结时间：不推进 tick（不产新事件、时钟停住）。玩家对话本身不经此路径，不受影响。
    this.guardedUpdate("playback", () => {
      if (!this.dialogueFreeze) this.playbackController?.update(delta);
    });
    this.playerController?.update(delta);

    // 边缘门：被控角色走到门附近自动穿行（WX-MAP-REQ-005 门方式）。
    // 防"落点即弹回"：到达冷却期内不触发；落在门上的门先压制，待走出释放半径再武装。
    if (!this.traveling && this.mapDoors.length > 0 && performance.now() > this.doorCooldownUntil) {
      const cid = this.playerController?.controlledCharacterId;
      const sprite = cid ? this.characterSprites.get(cid) : undefined;
      if (sprite) {
        for (const door of this.mapDoors) {
          const key = this.doorKey(door);
          const dist = Phaser.Math.Distance.Between(sprite.x, sprite.y, door.x, door.y);
          if (this.suppressedDoorKeys.has(key)) {
            if (dist > DOOR_RELEASE_RADIUS) this.suppressedDoorKeys.delete(key); // 离开后重新武装
            continue;
          }
          if (dist <= DOOR_TRIGGER_RADIUS) {
            void this.travelToMap(door.toMapId);
            break;
          }
        }
      }
    }
    // 对话期间不触发环境游走（所有人不动）。
    if (!this.isReplaying && !this.dialogueFreeze) {
      this.characterMovement?.updateAmbientMovement(
        performance.now(),
        this.playerController?.controlledCharacterId ?? null,
      );
    }
    const zoom = this.cameras.main.zoom;
    for (const sprite of this.characterSprites.values()) {
      sprite.syncOverlayZoom(zoom);
    }
    if (this.entityLayer) {
      this.entityLayer.list.sort((a, b) => {
        const ay = a instanceof CharacterSprite ? a.getSortFootY() : (a as Phaser.GameObjects.Sprite).y || 0;
        const by = b instanceof CharacterSprite ? b.getSortFootY() : (b as Phaser.GameObjects.Sprite).y || 0;
        return ay - by;
      });
    }
  }
}
