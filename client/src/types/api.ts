export interface GameTime {
  day: number;
  tick: number;
}

export interface MultiDayConfig {
  enabled: boolean;
  endOfDayText: string;
  newDayText: string;
  nextDayStartTime: string;
}

export interface SceneConfigInfo {
  sceneType: string;
  startTime: string;
  tickDurationMinutes: number;
  maxTicks: number | null;
  displayFormat: string;
  description: string;
  multiDay: MultiDayConfig;
}

export interface SceneRuntimeInfo {
  bounded: boolean;
  cycleTicks: number;
  naturalDayTicks: number;
  transitionEnabled: boolean;
}

export interface CharacterInfo {
  id: string;
  name: string;
  role: string;
  nickname: string;
  location: string;
  mapId?: string | null;
  x?: number | null;
  y?: number | null;
  mainAreaPointId?: string | null;
  emotion: string;
  currentAction: string | null;
  currentActionLabel?: string | null;
  /** WX-ACT-REQ-003 (spec/028) — display-only plan activity ("卖酒中" etc.), independent of currentAction. */
  planActivityLabel?: string | null;
  anchor?: { type: "region" | "element"; targetId: string } | null;
}

// 经济系统（Phase 3 / WX-ECON-REQ-004/005）
export interface VendorGoodInfo {
  goodId: string;
  name: string;
  kind: string;
  unitPrice: number;
  qty: number;
  // Phase 8（WX-REP-REQ-004）：声望调价后的实收价与货架基准价（可缺省，向后兼容）。
  basePrice?: number;
  effectiveUnitPrice?: number;
}

// Phase 8（WX-REP-REQ-005/006）：(holder 对 toward) 的声望层级 + 分值。
export interface ReputationInfo {
  score: number;
  tier: "friendly" | "neutral" | "wary";
  label: string;
}

export interface VendorInfo {
  npcId: string;
  occupation: string;
  goods: VendorGoodInfo[];
  buyerGold: number | null;
  reputation?: ReputationInfo | null;
}

export interface InventoryItemInfo {
  id: string;
  ownerId: string;
  kind: string;
  name: string;
  qty: number;
}

export interface InventoryInfo {
  characterId: string;
  gold: number;
  slots: number;
  items: InventoryItemInfo[];
}

export interface BuyResult {
  ok: boolean;
  code?: string;
  error?: string;
  goldAfter?: number;
  vendor?: VendorInfo;
  inventory?: InventoryItemInfo[];
}

// 战斗（Phase 10 / WX-COMBAT-REQ-002/004）
export interface AttackResult {
  ok: boolean;
  code?: string;
  error?: string;
  damage?: number;
  targetHpBefore?: number;
  targetHpAfter?: number;
  defeated?: boolean;
}

// 玩家数值与需求（Phase 4 / WX-NEED-REQ-002）
export interface NeedsInfo {
  characterId: string;
  hp: number;
  stamina: number;
  max: number;
}

export interface UseItemResult {
  ok: boolean;
  code?: string;
  error?: string;
  needs?: { hp: number; stamina: number; max: number };
  inventory?: InventoryItemInfo[];
}

// 多地图（WX-MAP-REQ-005）
export interface MapPortal {
  x: number;
  y: number;
}
export interface MapEdge {
  fromMapId: string;
  toMapId: string;
  fromSide?: string;
  toSide?: string;
  name?: string;
  fromPortal?: MapPortal;
  toPortal?: MapPortal;
}
export interface MapSummary {
  id: string;
  name: string;
  worldSize: { width: number; height: number; tileSize?: number } | null;
  assets: { tmj?: string; background?: string; walkableGrid?: string };
}
export interface MultiMapInfo {
  multiMap: boolean;
  maps: MapSummary[];
  mapGraph: MapEdge[];
}

export interface CharacterProfile {
  id: string;
  name: string;
  role: string;
  nickname: string;
  backstory?: string;
  appearanceHint?: string;
  coreMotivation: string;
  coreValues: string[];
  speakingStyle: string;
  fears: string[];
  socialStyle: string;
  tags: string[];
  [key: string]: unknown;
}

export interface CharacterDetail {
  profile: CharacterProfile;
  state: {
    location: string;
    mainAreaPointId?: string | null;
    currentAction: string | null;
    currentActionLabel?: string | null;
    /** WX-ACT-REQ-003 (spec/028) — display-only plan activity, independent of currentAction. */
    planActivityLabel?: string | null;
    emotionValence: number;
    emotionArousal: number;
    curiosity: number;
  };
  emotionLabel: string;
}

export interface DiaryEntry {
  day: number;
  content: string;
  createdAt: string;
}

/** WX-UX-REQ-003：确定性 NPC 日记（GET /api/diary/:characterId?day=N）。 */
export interface NpcDiary {
  characterId: string;
  characterName: string;
  day: number;
  mood: string;
  counts: {
    actionsStarted: number;
    actionsCompleted: number;
    conversations: number;
    importantMemories: number;
  };
  sections: {
    id: "schedule" | "dialogue" | "memories" | "mood";
    title: string;
    lines: string[];
  }[];
  text: string;
}

/** WX-UX-REQ-002：跳到明早（POST /api/fastforward/skip-to-morning）。 */
export interface SkipToMorningResult {
  ok: boolean;
  gameTime: WorldTimeInfo;
  ticksAdvanced: number;
  eventCount: number;
  targetReached: boolean;
}

export interface MemoryEntry {
  type: string;
  content: string;
  importance: number;
  createdAt: string;
}

/** WX-REL-REQ-005：关系图边（GET /api/relationships）。spec/020。 */
export interface RelationshipEdge {
  from: string;
  to: string;
  affinity: number;
  familiarity: number;
  label: string;
  labelIsFixed: boolean;
}

export interface DialogueTurn {
  speaker: string;
  content: string;
  innerMonologue?: string;
}

export interface DialogueEventData {
  conversationId: string;
  phase: "turn" | "complete";
  turns: DialogueTurn[];
  turnIndexStart: number;
  isFinal: boolean;
  participants: string[];
  memoriesGenerated?: Record<string, string>;
  endReason?: string;
}

export interface SimulationEvent {
  id: string;
  type: string;
  gameDay: number;
  gameTick: number;
  timeString?: string;
  period?: string;
  actorId?: string;
  targetId?: string;
  location?: string;
  data: any | DialogueEventData;
  innerMonologue?: string;
  dramScore?: number;
  createdAt: string;
}

export interface WorldTimeInfo extends GameTime {
  timeString: string;
  period: string;
}

// 任务（Phase 7 / WX-QUEST-REQ-006）
export interface QuestInfo {
  id: string;
  giverId: string;
  type: "fetch" | "deliver" | "talk";
  itemName?: string;
  targetId?: string;
  title: string;
  description: string;
  rewardGold: number;
  status: "offered" | "accepted" | "completed" | "failed";
}
export interface QuestListResult {
  characterId: string;
  quests: QuestInfo[];
}
export interface QuestActionResult {
  ok: boolean;
  code?: string;
  error?: string;
  eventId?: string;
  rewardGold?: number;
  gold?: number;
  quests?: QuestInfo[];
}

// 运行时新增角色（WX-ADDCHAR-REQ-003/004/005，spec/032）
export interface AddCharacterResult {
  id: string;
  name: string;
  role: string;
  factionId?: string;
  spriteJob: "triggered" | "skipped";
}

export interface SpriteStatusResult {
  status: "none" | "generating" | "done" | "failed";
  error?: string;
}

export interface LocationInfo {
  id: string;
  name: string;
  description: string;
}

export interface MainAreaPointInfo {
  id: string;
  name: string;
  x: number;
  y: number;
  adjacentPointIds: string[];
}

export interface TimelineMeta {
  id: string;
  worldId: string;
  createdAt: string;
  updatedAt: string;
  lastGameTime: GameTime;
  tickCount: number;
  status: "recording" | "stopped";
}

export interface TimelineWithWorld {
  worldId: string;
  worldName: string;
  source?: "user" | "library";
  isCurrent: boolean;
  timelines: TimelineMeta[];
}

export interface TimelineInitFrame {
  type: "init";
  gameTime: GameTime;
  characters: {
    id: string;
    name: string;
    location: string;
    mainAreaPointId: string | null;
  }[];
}

export interface TimelineTickFrame {
  type: "tick";
  gameTime: GameTime;
  events: SimulationEvent[];
}

export type TimelineFrame = TimelineInitFrame | TimelineTickFrame;
