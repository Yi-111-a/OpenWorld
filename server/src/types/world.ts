/** 游戏时间 */
export interface GameTime {
  day: number;
  tick: number;
}

/** 场景时间配置 */
export interface MultiDayConfig {
  enabled: boolean;
  endOfDayText: string;
  newDayText: string;
  nextDayStartTime: string;
}

export interface SceneConfig {
  sceneType: "closed" | "open";
  startTime: string;
  tickDurationMinutes: number;
  maxTicks: number | null;
  displayFormat: "modern" | "ancient_chinese" | "fantasy";
  description: string;
  multiDay: MultiDayConfig;
}

export interface WorldSizeConfig {
  width: number;
  height: number;
  tileSize?: number;
  gridWidth?: number;
  gridHeight?: number;
}

/** 区域配置（来自 world.json） */
export interface LocationConfig {
  id: string;
  name: string;
  description: string;
  adjacentLocations: string[];
  objects: ObjectConfig[];
}

export interface MainAreaPointConfig {
  id: string;
  name: string;
  x: number;
  y: number;
  adjacentPointIds: string[];
}

/** 可交互物件配置 */
export interface ObjectConfig {
  id: string;
  name: string;
  locationId: string;
  defaultState: string;
  capacity: number;
  interactions: InteractionConfig[];
}

/** 交互定义 */
export interface InteractionConfig {
  id: string;
  name: string;
  description?: string;
  availableWhenState: string[];
  duration: number;
  effects: Effect[];
  repeatable?: boolean;
  /** When true, this interaction requires dialogue with the anchored character instead of standalone object interaction */
  requiresAnchor?: boolean;
}

/** 世界级动作定义 */
export interface WorldActionConfig extends InteractionConfig {}

/** 交互效果 */
export interface Effect {
  type:
    | "world_state"
    | "character_need"
    | "character_memory"
    | "character_emotion";
  target: string;
  value: any;
}

/** 物件运行时状态（存 DB） */
export interface ObjectRuntimeState {
  objectId: string;
  locationId: string;
  state: string;
  stateDescription: string;
  currentUsers: string[];
}

/** 世界全局状态键值对 */
export interface WorldGlobalEntry {
  key: string;
  value: string;
}

/** WX-STORY-REQ-002 势力（来自 config/world.json 的 metadata.factions[]）。 */
export interface WorldFactionConfig {
  id: string;
  name?: string;
  stance?: string;
  description?: string;
}

/**
 * WX-ADDCHAR-REQ-001（spec/032）—— 造世界期写入的创意层世界观元数据
 * （`orchestrator/src/config-generator.mjs` 的 `metadata` 字段）。此前 server 侧从不消费
 * 这个字段，因此没有类型；现在 `character-expand.ts` / `POST /api/characters` 读它把新角色
 * 的人设/势力挂回既有世界观。可选、缺省 undefined：旧世界/手写 fixture 没有这个字段完全
 * 正常，读取方一律按"缺省 {}"优雅降级，不抛错。
 */
export interface WorldMetadataConfig {
  worldName?: string;
  worldDescription?: string;
  worldSocialContext?: string;
  originalPrompt?: string;
  factions?: WorldFactionConfig[];
  worldBlurb?: string;
}

/** 世界配置根结构 */
export interface WorldConfig {
  worldName?: string;
  worldDescription?: string;
  worldSocialContext?: string;
  contentLanguage?: "zh" | "en";
  originalPrompt?: string;
  scene?: SceneConfig;
  worldActions?: WorldActionConfig[];
  locations: LocationConfig[];
  mainAreaPoints?: MainAreaPointConfig[];
  worldSize?: WorldSizeConfig;
  metadata?: WorldMetadataConfig;
}
