import { EventEmitter } from "node:events";
import { WorldManager } from "../core/world-manager.js";
import { CharacterManager } from "../core/character-manager.js";
import { LLMClient } from "../llm/llm-client.js";
import { PromptBuilder } from "../llm/prompt-builder.js";
import { SimulationEngine } from "../simulation/simulation-engine.js";
import { DecisionMaker } from "../simulation/decision-maker.js";
import { DialogueGenerator } from "../simulation/dialogue-generator.js";
import { initDatabase, closeDb } from "../store/db.js";
import { reloadConfigs, loadMainQuestChain } from "../utils/config-loader.js";
import { TimelineManager } from "./timeline-manager.js";
import { seedEconomy } from "./economy-seed.js";
import { seedQuests, seedMainQuestChain, seedPersonalGoalQuests } from "./quest-seed.js";
import { clearAllSessions as clearPlayerDialogueSessions } from "./player-dialogue-sessions.js";
import { getMemoriesByCharacter } from "../store/memory-store.js";
import { resolveLocationCardAt } from "../core/locations.js";
import { cardsFor } from "../agent-brain/town-knowledge.js";
import { absoluteTick } from "../utils/time-helpers.js";
import type { SceneConfig } from "../types/index.js";
import type { InitFrameCharacter } from "./timeline-manager.js";

export class AppContext {
  worldManager!: WorldManager;
  characterManager!: CharacterManager;
  llmClient!: LLMClient;
  promptBuilder!: PromptBuilder;
  decisionMaker!: DecisionMaker;
  dialogueGenerator!: DialogueGenerator;
  simulationEngine!: SimulationEngine;
  timelineManager = new TimelineManager();

  eventBus = new EventEmitter();

  private worldDirPath?: string;
  private sceneConfigOverride: Partial<SceneConfig> | null = null;
  private _initialized = false;
  private tickEventsHandlerRegistered = false;

  async initialize(worldDirPath?: string): Promise<void> {
    this.worldDirPath = worldDirPath;

    if (worldDirPath) {
      const timelineId = this.timelineManager.initialize(worldDirPath);
      const dbPath = this.timelineManager.getTimelineDbPath(worldDirPath, timelineId);
      initDatabase(dbPath);
      this.rebuildRuntime();
      this.beginRecording();
    } else {
      initDatabase();
      this.buildMinimalRuntime();
    }

    this.registerTickEventsHandler();
    this._initialized = true;
  }

  get hasWorld(): boolean {
    return !!this.worldDirPath;
  }

  getWorldDir(): string | undefined {
    return this.worldDirPath;
  }

  switchWorld(worldDirPath: string): void {
    this.timelineManager.stopRecording();
    closeDb();

    // 换世界不残留进行中的玩家对话会话（WX-MOVE-REQ-007）。
    clearPlayerDialogueSessions();

    this.worldDirPath = worldDirPath;
    reloadConfigs();

    const timelineId = this.timelineManager.initialize(worldDirPath);
    const dbPath = this.timelineManager.getTimelineDbPath(worldDirPath, timelineId);
    initDatabase(dbPath);

    this.rebuildRuntime();
    this.beginRecording();
    this.eventBus.emit("simulation_status", { status: "idle" });
  }

  switchTimeline(timelineId: string): void {
    if (!this.worldDirPath) return;

    this.timelineManager.stopRecording();
    closeDb();

    this.timelineManager.initialize(this.worldDirPath, timelineId);
    const dbPath = this.timelineManager.getTimelineDbPath(this.worldDirPath, timelineId);
    initDatabase(dbPath);

    reloadConfigs();
    this.rebuildRuntime();
    this.beginRecording();
    this.eventBus.emit("simulation_status", { status: "idle" });
  }

  createNewTimeline(): void {
    if (!this.worldDirPath) return;

    this.timelineManager.stopRecording();
    closeDb();

    const newId = this.timelineManager.createTimeline(this.worldDirPath);
    const dbPath = this.timelineManager.getTimelineDbPath(this.worldDirPath, newId);
    initDatabase(dbPath);

    reloadConfigs();
    this.rebuildRuntime();
    this.beginRecording();
    this.eventBus.emit("simulation_status", { status: "idle" });
  }

  resetWorldState(): void {
    this.createNewTimeline();
  }

  setDevTickDurationMinutes(minutes: number): void {
    this.sceneConfigOverride = {
      ...(this.sceneConfigOverride ?? {}),
      tickDurationMinutes: minutes,
    };
    this.createNewTimeline();
  }

  private beginRecording(): void {
    const characters = this.getInitFrameCharacters();
    this.timelineManager.startRecording(characters);
  }

  private getInitFrameCharacters(): InitFrameCharacter[] {
    if (!this.characterManager) return [];
    return this.characterManager.getAllProfiles().map((profile) => {
      const state = this.characterManager.getState(profile.id);
      return {
        id: profile.id,
        name: profile.name,
        location: state?.location ?? "",
        mainAreaPointId: state?.mainAreaPointId ?? null,
      };
    });
  }

  private registerTickEventsHandler(): void {
    if (this.tickEventsHandlerRegistered) return;
    this.tickEventsHandlerRegistered = true;

    this.eventBus.on("tick_events", ({ gameTime, events }) => {
      this.timelineManager.appendTickEvents(gameTime, events);
    });
  }

  private buildMinimalRuntime(): void {
    if (!this.llmClient) {
      this.llmClient = new LLMClient();
    }
    if (!this.promptBuilder) {
      this.promptBuilder = new PromptBuilder();
      this.promptBuilder.initialize();
    }
  }

  private rebuildRuntime(): void {
    this.worldManager = new WorldManager();
    this.worldManager.initialize(this.worldDirPath);
    if (this.sceneConfigOverride) {
      this.worldManager.applySceneConfigOverride(this.sceneConfigOverride);
    }

    this.characterManager = new CharacterManager(this.worldManager);
    this.characterManager.initialize();

    // Phase 3/4：播种经济初值（钱包 + 商贩存量）+ 需求初值（满生命/满体力）。缺省播种，重启从世界 DB 恢复。
    seedEconomy(
      this.characterManager.getAllProfiles(),
      this.worldDirPath,
      absoluteTick(this.worldManager.getCurrentTime()),
    );

    // Phase 7：由 NPC 记忆确定性派生任务并幂等播种（offered=隐式；接取/完成落库，重启恢复）。
    seedQuests({
      npcs: this.characterManager.getAllProfiles().map((p) => ({ id: p.id, name: p.name })),
      getMemories: (id) => getMemoriesByCharacter(id),
      gameTime: this.worldManager.getCurrentTime(),
      resolveName: (id) => {
        try {
          return this.characterManager.getProfile(id).name;
        } catch {
          return undefined;
        }
      },
    });

    // WX-STORY-REQ-003：造世界时生成的主线任务大纲（config/quests.json，若有）幂等播种进
    // quests 表；没有该文件的旧世界/手写 fixture 是纯空操作（loadMainQuestChain 从不抛错）。
    seedMainQuestChain(loadMainQuestChain(), this.worldManager.getCurrentTime());

    // WX-QUEST-REQ-012：对每个有 personalGoal 的 NPC 确定性派生恰一条专属支线任务并幂等播种；
    // 无该字段的角色（旧世界/未生成）零动作，向后兼容。
    seedPersonalGoalQuests(this.characterManager.getAllProfiles(), this.worldManager.getCurrentTime());

    if (!this.llmClient) {
      this.llmClient = new LLMClient();
    }

    this.characterManager.memoryManager.setLLMClient(this.llmClient);

    if (!this.promptBuilder) {
      this.promptBuilder = new PromptBuilder();
      this.promptBuilder.initialize();
    }
    this.promptBuilder.setContentLanguage(this.worldManager.getContentLanguage());
    // WX-FLAVOR-REQ-001 — 世界观卡来源：让 buildDiaryMessages/buildReflectionMessages 等
    // 不显式传 worldSocialContext 的调用方也能拿到世界观卡，无需改动 simulation-engine.ts。
    this.promptBuilder.setWorldviewSource({
      worldSocialContext: this.worldManager.getWorldSocialContext(),
      worldDescription: this.worldManager.getWorldDescription(),
      originalPrompt: this.worldManager.getOriginalPrompt(),
    });

    this.decisionMaker = new DecisionMaker(
      this.llmClient,
      this.promptBuilder,
      this.characterManager,
      this.worldManager,
    );

    // WX-FLAVOR-REQ-003 × WX-LOC-REQ-002 接线：对话 prompt 的地点行由地点语义卡提供。
    // 卡缺失/坐标不中 → null（不注入，现状行为）；provider 只读、失败回 null，绝不破坏对话。
    const worldManagerRef = this.worldManager;
    const locationCardProvider = (
      mapId: string | null | undefined,
      x: number,
      y: number,
    ) => {
      try {
        if (!mapId) return null;
        const worldDir = this.getWorldDir();
        if (!worldDir) return null;
        const card = resolveLocationCardAt(cardsFor(worldDir, worldManagerRef), mapId, x, y, 160);
        return card ? { name: card.name, purpose: card.purpose, owner: card.owner ?? undefined } : null;
      } catch {
        return null;
      }
    };

    this.dialogueGenerator = new DialogueGenerator(
      this.llmClient,
      this.promptBuilder,
      this.characterManager,
      this.worldManager,
      { locationCardProvider },
    );

    this.simulationEngine = new SimulationEngine(
      this.worldManager,
      this.characterManager,
      this.llmClient,
      this.promptBuilder,
    );
  }
}

export const appContext = new AppContext();
