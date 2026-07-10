import type { GameTime } from "./world.js";

export type SimEventType =
  | "action_start"
  | "action_end"
  | "movement"
  | "dialogue"
  | "relationship_change"
  | "memory_formed"
  | "emotion_shift"
  | "world_state_change"
  | "event_triggered"
  | "diary_entry"
  | "daily_plan"
  | "reflection"
  | "npc_goods_sold"
  | "npc_goods_bought"
  | "item_used"
  | "quest_accepted"
  | "quest_completed"
  | "reputation_changed"
  | "combat_attack"
  | "quest_abandoned"
  | "vendor_restocked"
  // WX-MOOD-REQ-001（spec/031 §4）—— 类型先落地；WX-MOOD-REQ-002 目前仍未建 emit `mood_changed`
  // 的判定/编排逻辑（跨界触发的具体时机仍待后续 requirement），本轮只新增下面的
  // `mental_break_triggered`（重度阈值一次性事件，见 simulation/mental-break.ts）。
  | "mood_changed"
  // WX-MOOD-REQ-002（spec/031 §4，重度阈值）—— mood 跌破 extreme 阈值时的一次性"当众爆发"事件。
  // 镜像 director.ts 的 event_triggered 注入写法（直接 eventStore.appendEvent + addMemory，
  // 不经 HTTP、不新建执行引擎）；触发与否是确定性阈值判断，不由 LLM 决定（WX-SEC-REQ-001）。
  | "mental_break_triggered"
  // WX-ADDCHAR-REQ-002/003（spec/032）—— 运行时新增角色：一次性事件，标记某角色由
  // `POST /api/characters` 在运行中途创建（区别于世界初始化时就存在的角色）。由 API 路由
  // （§3）在 `CharacterManager.addProfile()` 成功后 append，`addProfile` 本身不发事件
  // （保持"内存+落盘"纯操作与"发不发事件"两件事分工，镜像 mental-break.ts 与
  // simulation-engine.ts 的既有分工）。
  | "character_added";

export interface SimulationEvent {
  id: string;
  gameDay: number;
  gameTick: number;
  type: SimEventType;
  actorId?: string;
  targetId?: string;
  location: string;
  data: Record<string, any>;
  innerMonologue?: string;
  dramScore?: number;
  tags: string[];
}

export interface DialogueResult {
  participants: string[];
  location: string;
  turns: DialogueTurn[];
  memoriesGenerated: Record<string, string>;
  tags: string[];
  endReason?: string;
}

export interface DialogueTurn {
  speaker: string;
  content: string;
  innerMonologue?: string;
}

export type DialogueEventPhase = "turn" | "complete";

export type DialogueSessionStatus = "active" | "finalizing" | "completed";

export interface DialogueSession {
  id: string;
  participants: [string, string];
  location: string;
  startedAt: GameTime;
  lastUpdatedAt: GameTime;
  status: DialogueSessionStatus;
  nextSpeaker: string;
  transcript: DialogueTurn[];
  turnsThisTick: number;
  totalTurns: number;
  initiatorId: string;
  motivation: string;
  pendingReason?: string;
  endReason?: string;
  tags: string[];
}

export interface DialogueTurnGeneration {
  turn: DialogueTurn;
  shouldContinue: boolean;
  suggestedNextSpeaker?: string;
  endReason?: string;
  tags: string[];
}

export interface DialogueEventData {
  conversationId: string;
  phase: DialogueEventPhase;
  turns: DialogueTurn[];
  turnIndexStart: number;
  isFinal: boolean;
  participants: string[];
  memoriesGenerated?: Record<string, string>;
  endReason?: string;
}

/** 感知结果（传给 AI 的当前环境信息） */
export interface Perception {
  currentLocation: string;
  locationDescription: string;
  myZone?: string;
  objectsHere: {
    id: string;
    name: string;
    state: string;
    stateDescription: string;
    availableInteractions: string[];
  }[];
  charactersHere: {
    id: string;
    name: string;
    currentAction: string | null;
    emotionLabel?: string;
    appearanceHint?: string;
    locationId?: string;
    locationName?: string;
    zone?: string;
  }[];
  recentEnvironmentChanges: string[];
  recentActions: string[];
}

/** AI 决策输出 */
export interface ActionDecision {
  actionType: "interact_object" | "world_action" | "talk_to" | "move_to" | "move_within_main_area" | "idle";
  targetId: string;
  interactionId?: string;
  reason: string;
  innerMonologue?: string;
}
