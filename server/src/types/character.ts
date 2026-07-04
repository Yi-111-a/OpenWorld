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

  /**
   * WX-LOC-REQ-003 — 该角色的家 / 工作地 mainAreaPoint id（指向 locations.json 里对应地点卡）。
   * 可选、向后兼容：旧角色档案缺此字段时为 `undefined`，PlaceResolver 落回既有
   * anchorPointId/zone 兜底行为（spec/025 §3）。
   */
  homePointId?: string | null;
  workPointId?: string | null;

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

  /**
   * WX-FLAVOR-REQ-002 — 来自 `<worldDir>/config/personas.json` 的可选人设润色卡。
   * 存在时 `speakingStyle` 已在 `normalizeCharacterProfile` 合并阶段被其 `speakingStyle`
   * 覆盖（优先于档案素体字段）；此处保留原始卡片供 prompt 组装读取
   * `catchphrases`/`concerns`/`cyberpunkTraits` 等补充小节。文件缺失或该 NPC 无条目时为
   * `undefined`，不影响现状行为。
   */
  personaCard?: PersonaCard;
}

/**
 * WX-FLAVOR-REQ-002 — `<worldDir>/config/personas.json` 里单个 NPC 的润色人设卡。
 * 由一次性润色脚本（`server/scripts/polish-personas.mjs`）产出，或人工编写。
 * 所有字段可选：缺字段不报错，只是对应人设段小节不出现。
 */
export interface PersonaCard {
  speakingStyle?: string;
  catchphrases?: string[];
  concerns?: string[];
  /** 本次润色产出的字段名沿用"cyberpunk"字面，但内容不做任何硬编码假设，任意世界均可填任意文本。 */
  cyberpunkTraits?: string;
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
