import type {
  CharacterProfile,
  CharacterState,
  GameTime,
  SimulationEvent,
  DiaryEntry,
} from "../types/index.js";
import type { WorldManager } from "./world-manager.js";
import { loadCharacterProfiles } from "../utils/config-loader.js";
import { generateId } from "../utils/id-generator.js";
import * as charStateStore from "../store/character-state-store.js";
import { MemoryManager } from "./memory-manager.js";
import { decayNeeds } from "./needs-manager.js";
import { decayEmotion } from "./emotion-manager.js";
import { getDb } from "../store/db.js";
import * as memoryStore from "../store/memory-store.js";

export class CharacterManager {
  memoryManager: MemoryManager;

  private profiles: Map<string, CharacterProfile> = new Map();

  constructor(private worldManager: WorldManager) {
    this.memoryManager = new MemoryManager();
  }

  initialize(): void {
    const profiles = loadCharacterProfiles();

    for (const p of profiles) {
      this.profiles.set(p.id, p);
    }

    const occupiedPointIds = new Set<string>();
    const spawnSeedSalt = `init:${Date.now().toString(36)}`;
    for (const profile of profiles) {
      this.initializeOneCharacter(profile, occupiedPointIds, spawnSeedSalt);
    }
  }

  /**
   * WX-ADDCHAR-REQ-002（spec/032 §2）—— 非行为改变重构：抽出 `initialize()` 原内联循环体，
   * 供 `initialize()`（批量、共享同一 occupiedPointIds/spawnSeedSalt）与 `addProfile()`
   * （单个、独立 occupiedPointIds/spawnSeedSalt）复用，逻辑与重构前逐字节一致。
   * 落生成的出生点（若有）写回调用方传入的 `occupiedPointIds`，供批量循环里下一个角色
   * 避让本角色抢到的锚点。
   */
  private initializeOneCharacter(
    profile: CharacterProfile,
    occupiedPointIds: Set<string>,
    spawnSeedSalt: string,
  ): void {
    const state = buildInitialCharacterState(
      profile,
      this.worldManager,
      occupiedPointIds,
      spawnSeedSalt,
    );
    if (state.mainAreaPointId) {
      occupiedPointIds.add(state.mainAreaPointId);
    }
    charStateStore.initCharacterState(state);

    for (const initMem of profile.initialMemories) {
      if (
        memoryStore.hasMemory(
          profile.id,
          initMem.type,
          initMem.content,
          1,
          0,
        )
      ) {
        continue;
      }

      this.memoryManager.addMemory({
        characterId: profile.id,
        type: initMem.type,
        content: initMem.content,
        gameTime: { day: 1, tick: 0 },
        importance: initMem.importance,
        emotionalValence: initMem.emotionalValence,
        emotionalIntensity: initMem.emotionalIntensity,
        relatedCharacters: initMem.relatedCharacters,
        relatedLocation: initMem.relatedLocation,
        relatedObjects: initMem.relatedObjects,
        tags: initMem.tags,
      });
    }

    if (profile.backstory) {
      const backstoryMemContent = profile.backstory;
      if (
        !memoryStore.hasMemory(profile.id, "experience", backstoryMemContent, 1, 0)
      ) {
        this.memoryManager.addMemory({
          characterId: profile.id,
          type: "experience",
          content: backstoryMemContent,
          gameTime: { day: 1, tick: 0 },
          importance: 8,
          emotionalValence: 0,
          emotionalIntensity: 3,
          relatedCharacters: [],
          relatedLocation: profile.startPosition,
          relatedObjects: [],
          tags: ["backstory"],
        });
      }
    }
  }

  /**
   * WX-ADDCHAR-REQ-002（spec/032 §2）—— 运行时新增角色：把 profile 加入内存态 Map、
   * 算出生位置（避让所有既有角色*当前*占用的 mainAreaPointId，而不是重放各自的初始出生点——
   * 既有角色可能早已因模拟走动离开了出生点，用"当前占用点"集合能更准确地避免新角色刚出生
   * 就和某个正在原地的角色叠在一起）、初始化角色状态行 + 写入初始记忆/背景记忆。
   * 不落盘、不发事件、不触碰任何既有角色的状态——这三件事分别由 `writeCharacterProfile`
   * （config-loader.ts）、调用方（API 路由，spec/032 §3）、"只读其它角色的状态、只写自己的
   * 状态行"这条不变量负责。
   */
  addProfile(profile: CharacterProfile, opts?: { mapId?: string | null }): void {
    if (opts && opts.mapId !== undefined) {
      profile.mapId = opts.mapId;
    }

    const occupiedPointIds = new Set<string>();
    for (const existing of this.getAllProfiles()) {
      const state = charStateStore.getCharacterState(existing.id);
      if (state.mainAreaPointId) {
        occupiedPointIds.add(state.mainAreaPointId);
      }
    }

    this.profiles.set(profile.id, profile);
    this.initializeOneCharacter(profile, occupiedPointIds, `add:${profile.id}`);
  }

  getProfile(charId: string): CharacterProfile {
    const p = this.profiles.get(charId);
    if (!p) throw new Error(`Profile not found: ${charId}`);
    return p;
  }

  getAllProfiles(): CharacterProfile[] {
    return Array.from(this.profiles.values());
  }

  /** Editable subset of CharacterProfile fields. */
  static readonly EDITABLE_FIELDS = [
    "coreMotivation", "coreValues", "speakingStyle",
    "fears", "backstory", "socialStyle", "tags",
  ] as const;

  patchProfile(
    charId: string,
    patch: Partial<Pick<CharacterProfile, (typeof CharacterManager.EDITABLE_FIELDS)[number]>>,
  ): CharacterProfile {
    const existing = this.profiles.get(charId);
    if (!existing) throw new Error(`Profile not found: ${charId}`);
    const cleaned: Record<string, unknown> = {};
    for (const key of CharacterManager.EDITABLE_FIELDS) {
      if (key in patch) cleaned[key] = (patch as Record<string, unknown>)[key];
    }
    const updated = { ...existing, ...cleaned };
    this.profiles.set(charId, updated);
    return updated;
  }

  getState(charId: string): CharacterState {
    return charStateStore.getCharacterState(charId);
  }

  getAllStates(): CharacterState[] {
    return charStateStore.getAllCharacterStates();
  }

  resetStatesForNewScene(): void {
    const occupiedPointIds = new Set<string>();
    const currentTime = this.worldManager.getCurrentTime();
    const spawnSeedSalt = `scene:${currentTime.day}:${Date.now().toString(36)}`;

    for (const profile of this.getAllProfiles()) {
      const initialState = buildInitialCharacterState(
        profile,
        this.worldManager,
        occupiedPointIds,
        spawnSeedSalt,
      );
      if (initialState.mainAreaPointId) {
        occupiedPointIds.add(initialState.mainAreaPointId);
      }

      charStateStore.updateCharacterState(profile.id, {
        location: initialState.location,
        mainAreaPointId: initialState.mainAreaPointId,
        currentAction: initialState.currentAction,
        currentActionTarget: initialState.currentActionTarget,
        actionStartTick: initialState.actionStartTick,
        actionEndTick: initialState.actionEndTick,
        emotionValence: initialState.emotionValence,
        emotionArousal: initialState.emotionArousal,
        curiosity: initialState.curiosity,
        dailyPlan: initialState.dailyPlan,
      });
    }
  }

  updateState(charId: string, patch: Partial<CharacterState>): void {
    charStateStore.updateCharacterState(charId, patch);
  }

  tickPassiveUpdate(charId: string, currentTime: GameTime): SimulationEvent[] {
    const state = this.getState(charId);
    const profile = this.getProfile(charId);

    const needsPatch = decayNeeds(state, profile, currentTime.tick);
    const emotionResult = decayEmotion({
      valence: state.emotionValence,
      arousal: state.emotionArousal,
    });

    const fullPatch: Partial<CharacterState> = {
      ...needsPatch,
      emotionValence: emotionResult.valence,
      emotionArousal: emotionResult.arousal,
    };

    charStateStore.updateCharacterState(charId, fullPatch);
    return [];
  }

  getCharactersAtLocation(
    locationId: string,
  ): { profile: CharacterProfile; state: CharacterState }[] {
    const states = charStateStore.getCharactersByLocation(locationId);
    return states.map((s) => ({
      profile: this.getProfile(s.characterId),
      state: s,
    }));
  }

  addDiaryEntry(charId: string, gameDay: number, content: string): DiaryEntry {
    const entry: DiaryEntry = {
      id: generateId(),
      characterId: charId,
      gameDay,
      content,
    };

    getDb()
      .prepare(
        `INSERT INTO diary_entries (id, character_id, game_day, content) VALUES (?, ?, ?, ?)`,
      )
      .run(entry.id, entry.characterId, entry.gameDay, entry.content);

    return entry;
  }

  getDiaryEntries(charId: string, gameDay?: number): DiaryEntry[] {
    if (gameDay !== undefined) {
      return (
        getDb()
          .prepare(
            "SELECT * FROM diary_entries WHERE character_id = ? AND game_day = ? ORDER BY rowid",
          )
          .all(charId, gameDay) as any[]
      ).map(rowToDiary);
    }

    return (
      getDb()
        .prepare(
          "SELECT * FROM diary_entries WHERE character_id = ? ORDER BY game_day, rowid",
        )
        .all(charId) as any[]
    ).map(rowToDiary);
  }
}

function rowToDiary(row: any): DiaryEntry {
  return {
    id: row.id,
    characterId: row.character_id,
    gameDay: row.game_day,
    content: row.content,
  };
}

function buildInitialCharacterState(
  profile: CharacterProfile,
  worldManager: WorldManager,
  occupiedPointIds: Set<string>,
  spawnSeedSalt: string,
): CharacterState {
  const spawnSeed = `${profile.id}:${spawnSeedSalt}`;
  let mainAreaPointId: string | null = null;
  if (profile.startPosition === "main_area") {
    if (profile.anchor?.type === "element") {
      const elementPointId = `element_${profile.anchor.targetId}`;
      const point = worldManager.getMainAreaPoint(elementPointId);
      // Anchored characters always spawn at their anchor point, even if it's
      // in a small disconnected component of the point graph.
      mainAreaPointId = point
        ? elementPointId
        : worldManager.getSpreadMainAreaPointId(spawnSeed, occupiedPointIds);
    } else {
      mainAreaPointId = worldManager.getSpreadMainAreaPointId(spawnSeed, occupiedPointIds);
    }
  }

  return {
    characterId: profile.id,
    location: profile.startPosition,
    mapId: profile.mapId ?? null,
    mainAreaPointId,
    currentAction: null,
    currentActionTarget: null,
    actionStartTick: 0,
    actionEndTick: 0,
    emotionValence: 1,
    emotionArousal: clampStat(3 + profile.extraversionLevel * 2),
    curiosity: clampStat(64 + profile.intuitionLevel * 20),
    dailyPlan: null,
  };
}

function clampStat(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}
