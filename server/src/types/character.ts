export type MemoryType =
  | "observation"
  | "conversation"
  | "hearsay"
  | "experience"
  | "reflection"
  | "emotion"
  | "dream";

/** 角色人设配置（来自 JSON 文件，恒定层） */
export interface CharacterProfile {
  id: string;
  name: string;
  role: string;
  nickname: string;
  startPosition: string;
  /** 多地图：该角色所属图 id（单图世界省略 → 视为唯一图）。WX-MAP-REQ-003 */
  mapId?: string | null;
  backstory?: string;
  appearanceHint?: string;

  coreMotivation: string;
  coreValues: string[];
  speakingStyle: string;
  fears: string[];

  preferredLocations: string[];
  preferredActivities: string[];
  socialStyle: "extrovert" | "introvert_selective" | "introvert";
  extraversionLevel: number;
  intuitionLevel: number;

  skills: string[];
  writeDiary: boolean;
  fourthWallCandidate: boolean;
  tags: string[];

  initialMemories: Omit<
    MemoryEntry,
    | "id"
    | "characterId"
    | "gameDay"
    | "gameTick"
    | "accessCount"
    | "isLongTerm"
    | "decayFactor"
  >[];

  /** 锚定：限制角色必须待在某个区域或可交互元素附近 */
  anchor?: CharacterAnchor;

  /** 仅为知名 IP 角色而填，普通原创角色应为 undefined */
  iconicCues?: IconicCues;
  canonicalRefs?: CanonicalRefs;
}

export interface CharacterAnchor {
  type: "region" | "element";
  targetId: string;
}

export interface IconicCues {
  speechQuirks: string[];
  catchphrases: string[];
  behavioralTics: string[];
}

export interface CanonicalRefs {
  source?: string;
  keyRelationships: string[];
  signatureMoments: string[];
}

/** 角色运行时状态（存 DB，易变层） */
export interface CharacterState {
  characterId: string;
  location: string;
  /** 多地图：角色当前所属图 id（单图世界为 null/缺省）。WX-MAP-REQ-003/004 */
  mapId?: string | null;
  mainAreaPointId: string | null;
  currentAction: string | null;
  currentActionTarget: string | null;
  actionStartTick: number;
  actionEndTick: number;

  emotionValence: number;
  emotionArousal: number;

  curiosity: number;

  dailyPlan: string | null;
}

/** 记忆条目 */
export interface MemoryEntry {
  id: string;
  characterId: string;
  type: MemoryType;
  content: string;
  gameDay: number;
  gameTick: number;
  importance: number;
  emotionalValence: number;
  emotionalIntensity: number;
  relatedCharacters: string[];
  relatedLocation: string;
  relatedObjects: string[];
  tags: string[];
  decayFactor: number;
  accessCount: number;
  isLongTerm: boolean;
  embedding?: number[];
  /**
   * WX-GOSSIP-REQ-002 — 溯源：最初亲历此事的角色 id（仅 hearsay 有意义）。
   * 可选字段，向后兼容：旧记忆无此字段时为 `undefined`。
   */
  sourceCharacterId?: string;
  /**
   * WX-GOSSIP-REQ-002 — 直接告知当前持有者的角色 id（可能等于 sourceCharacterId，即一手转述）。
   * 可选字段，向后兼容：旧记忆无此字段时为 `undefined`。
   */
  viaCharacterId?: string;
  /**
   * WX-GOSSIP-REQ-002 — 代际：0=源头亲历，1=第一手转述，2=再传……仅 hearsay 有意义。
   * 可选字段，向后兼容：旧记忆无此字段时为 `undefined`。
   */
  generation?: number;
}

/** 日程计划 */
export interface DailyPlan {
  characterId: string;
  gameDay: number;
  items: PlanItem[];
}

export interface PlanItem {
  period: "morning" | "midday" | "afternoon" | "evening" | "night";
  plan: string;
  motivation: string;
  location?: string;
}

/** 日记 */
export interface DiaryEntry {
  id: string;
  characterId: string;
  gameDay: number;
  content: string;
}
