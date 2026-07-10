import type {
  CharacterInfo,
  CharacterDetail,
  DiaryEntry,
  MemoryEntry,
  SimulationEvent,
  WorldTimeInfo,
  LocationInfo,
  GameTime,
  MainAreaPointInfo,
  SceneConfigInfo,
  SceneRuntimeInfo,
  TimelineMeta,
  TimelineWithWorld,
  TimelineFrame,
} from "../../types/api";

const API_BASE = "/api";

async function requestJSON<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, init);
  if (!res.ok) {
    let detail = "";
    try {
      const body = await res.json();
      detail = body.error ? `: ${body.error}` : "";
    } catch {
      // Ignore non-JSON error bodies.
    }
    throw new Error(`API ${res.status}${detail}`);
  }
  return res.json();
}

function fetchJSON<T>(path: string): Promise<T> {
  return requestJSON(path);
}

function postJSON<T>(path: string, body?: unknown): Promise<T> {
  return requestJSON(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function deleteJSON<T>(path: string): Promise<T> {
  return requestJSON(path, { method: "DELETE" });
}

function patchJSON<T>(path: string, body?: unknown): Promise<T> {
  return requestJSON(path, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export interface WorldInfo {
  worldName: string;
  worldDescription: string;
  originalPrompt?: string;
  currentWorldId?: string | null;
  currentTimelineId?: string | null;
  sceneConfig: SceneConfigInfo;
  sceneRuntime: SceneRuntimeInfo;
  mainAreaPoints?: MainAreaPointInfo[];
  timelineTickCount?: number;
}

export type WorldSource = "user" | "library";

export interface GeneratedWorldSummary {
  id: string;
  worldName: string;
  source: WorldSource;
  isCurrent: boolean;
  timelineCount?: number;
}

export interface GeneratedWorldListResponse {
  currentWorldId: string | null;
  currentTimelineId: string | null;
  worlds: GeneratedWorldSummary[];
  libraryWorlds: GeneratedWorldSummary[];
}

export type CreateJobSizeK = 1 | 2 | 4;

export type CreateJobPhase = 1 | 2 | 3 | 4;

export type CreateJobEvent =
  | { kind: "job_started"; at: number; jobId: string; prompt: string; sizeK: CreateJobSizeK }
  | { kind: "phase"; at: number; phase: CreateJobPhase; label: string }
  | { kind: "step"; at: number; phase: CreateJobPhase; step: string; label: string }
  | { kind: "info"; at: number; label: string }
  | { kind: "world_id"; at: number; worldId: string }
  | { kind: "log"; at: number; stream: "stdout" | "stderr"; line: string }
  | { kind: "job_done"; at: number; worldId: string; worldName?: string }
  | { kind: "job_error"; at: number; message: string; tail: string[] };

export interface CreateJobSnapshot {
  jobId: string;
  status: "running" | "done" | "error";
  prompt: string;
  sizeK: CreateJobSizeK;
  phase: CreateJobPhase | null;
  step: string | null;
  startedAt: number;
  finishedAt: number | null;
  worldId: string | null;
  worldName: string | null;
  error: string | null;
}

export class JobConflictError extends Error {
  activeJobId: string;
  constructor(message: string, activeJobId: string) {
    super(message);
    this.name = "JobConflictError";
    this.activeJobId = activeJobId;
  }
}

export const apiClient = {
  getWorldTime(): Promise<WorldTimeInfo> {
    return fetchJSON("/world/time");
  },

  getWorldInfo(): Promise<WorldInfo> {
    return fetchJSON("/world/info");
  },

  getGeneratedWorlds(): Promise<GeneratedWorldListResponse> {
    return fetchJSON("/world/worlds");
  },

  getLocations(): Promise<LocationInfo[]> {
    return fetchJSON("/world/locations");
  },

  getCharacters(): Promise<CharacterInfo[]> {
    return fetchJSON("/characters");
  },

  getCharacterDetail(id: string): Promise<CharacterDetail> {
    return fetchJSON(`/characters/${id}`);
  },


  getDiary(id: string, day?: number): Promise<DiaryEntry[]> {
    const q = day != null ? `?day=${day}` : "";
    return fetchJSON(`/characters/${id}/diary${q}`);
  },

  // WX-UX-REQ-003：确定性 NPC 日记（记忆+事件模板拼接，只读、零 LLM）。
  getNpcDiary(id: string, day?: number): Promise<import("../../types/api").NpcDiary> {
    const q = day != null ? `?day=${day}` : "";
    return fetchJSON(`/diary/${encodeURIComponent(id)}${q}`);
  },

  // WX-UX-REQ-002：跳到明早（服务端循环现有单步 tick 至下一游戏日 tick0）。
  skipToMorning(): Promise<import("../../types/api").SkipToMorningResult> {
    return postJSON("/fastforward/skip-to-morning");
  },

  // WX-REL-REQ-005：关系图全量边（只读，门控关/无数据时为空数组）。
  getRelationships(): Promise<import("../../types/api").RelationshipEdge[]> {
    return fetchJSON("/relationships");
  },

  getMemories(id: string): Promise<MemoryEntry[]> {
    return fetchJSON(`/characters/${id}/memories`);
  },

  getEvents(params: {
    fromDay?: number;
    toDay?: number;
    type?: string;
    actorId?: string;
    limit?: number;
    offset?: number;
  }): Promise<SimulationEvent[]> {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v != null) q.set(k, String(v));
    }
    return fetchJSON(`/events?${q}`);
  },

  getEventsByRange(from: GameTime, to: GameTime): Promise<SimulationEvent[]> {
    const q = new URLSearchParams({
      fromDay: String(from.day),
      fromTick: String(from.tick),
      toDay: String(to.day),
      toTick: String(to.tick),
    });
    return fetchJSON(`/events/range?${q}`);
  },

  getHighlights(minScore = 6, limit = 20): Promise<SimulationEvent[]> {
    return fetchJSON(`/events/highlights?minScore=${minScore}&limit=${limit}`);
  },

  simulateTick(context: {
    worldId: string;
    timelineId: string;
  }): Promise<{
    ok: boolean;
    gameTime: WorldTimeInfo;
    eventCount: number;
    events: SimulationEvent[];
    activeSimulationTicks?: number;
    canSwitchContext?: boolean;
  }> {
    return postJSON("/simulation/tick", context);
  },

  simulateDay(): Promise<{ ok: boolean; gameTime: WorldTimeInfo; eventCount: number }> {
    return postJSON("/simulation/day");
  },

  switchWorld(worldId: string): Promise<{
    ok: boolean;
    currentWorldId: string;
    worldName: string;
  }> {
    return postJSON("/world/select", { worldId });
  },

  resetWorld(): Promise<{ ok: boolean; gameTime: WorldTimeInfo }> {
    return postJSON("/simulation/reset");
  },

  setDevTickDurationMinutes(tickDurationMinutes: 15 | 30 | 60): Promise<{
    ok: boolean;
    gameTime: WorldTimeInfo;
    sceneConfig: SceneConfigInfo;
    sceneRuntime: SceneRuntimeInfo;
  }> {
    return postJSON("/world/dev/tick-duration", { tickDurationMinutes });
  },

  godBroadcast(params: {
    content: string;
    scope?: string;
    tone?: string;
    tags?: string[];
    writeMemory?: boolean;
  }): Promise<{ ok: boolean; event: SimulationEvent; memoryWrittenTo: number }> {
    return postJSON("/god/broadcast", params);
  },

  godWhisper(params: {
    characterId: string;
    content: string;
    importance?: number;
    type?: "observation" | "dream" | "reflection" | "experience";
    tags?: string[];
    emotionalValence?: number;
    emotionalIntensity?: number;
  }): Promise<{ ok: boolean; memory: MemoryEntry }> {
    return postJSON("/god/whisper", params);
  },

  // 运行时新增角色（WX-ADDCHAR-REQ-003/005，spec/032）
  addCharacter(params: {
    blurb: string;
    mapId?: string;
  }): Promise<import("../../types/api").AddCharacterResult> {
    return postJSON("/characters", params);
  },

  getSpriteStatus(id: string): Promise<import("../../types/api").SpriteStatusResult> {
    return fetchJSON(`/characters/${encodeURIComponent(id)}/sprite-status`);
  },

  sandboxChatStart(params: {
    characterId: string;
    userIdentity?: string;
  }): Promise<{
    ok: boolean;
    sessionId: string;
    character: { id: string; name: string; role: string };
  }> {
    return postJSON("/sandbox/chat/start", params);
  },

  sandboxChatSend(params: {
    sessionId: string;
    message: string;
  }): Promise<{
    ok: boolean;
    reply: string;
    character: { id: string; name: string };
  }> {
    return postJSON("/sandbox/chat/message", params);
  },

  sandboxChatGet(sessionId: string): Promise<{
    ok: boolean;
    sessionId: string;
    characterId: string;
    userIdentity: string;
    history: Array<{ role: "user" | "character"; content: string }>;
  }> {
    return fetchJSON(`/sandbox/chat/${sessionId}`);
  },

  sandboxChatClose(sessionId: string): Promise<{ ok: boolean }> {
    return postJSON("/sandbox/chat/close", { sessionId });
  },

  patchCharacterProfile(
    id: string,
    patch: Record<string, unknown>,
  ): Promise<{ ok: boolean; profile: Record<string, unknown> }> {
    return patchJSON(`/characters/${id}/profile`, patch);
  },

  patchCharacterRuntimeState(
    id: string,
    patch: { mainAreaPointId?: string | null },
  ): Promise<{ ok: boolean; state: Record<string, unknown> }> {
    return patchJSON(`/characters/${id}/runtime-state`, patch);
  },

  // --- 玩家控制层（WX-MOVE-REQ-001 / 004）---

  controlCharacter(characterId: string): Promise<{
    ok: boolean;
    controlledCharacterId: string | null;
    characters: { id: string; controlledBy: string | null }[];
  }> {
    return postJSON("/control", { characterId });
  },

  releaseCharacter(characterId: string): Promise<{
    ok: boolean;
    controlledCharacterId: string | null;
    characters: { id: string; controlledBy: string | null }[];
  }> {
    return postJSON("/release", { characterId });
  },

  getControlState(): Promise<{
    controlledCharacterId: string | null;
    characters: { id: string; controlledBy: string | null }[];
  }> {
    return fetchJSON("/state");
  },

  moveSelf(
    characterId: string,
    x: number,
    y: number,
  ): Promise<{ ok: boolean; characterId: string; x: number; y: number }> {
    return postJSON("/move-self", { characterId, x, y });
  },

  // 发起：被控角色对邻近 AI 角色开聊，目标 NPC 先开口（返回开场轮 + 对话事件）。
  playerDialogue(
    characterId: string,
    targetId: string,
  ): Promise<{
    ok: boolean;
    conversationId: string;
    turns: { speaker: string; content: string }[];
    events: SimulationEvent[];
    done?: boolean;
  }> {
    return postJSON("/player-dialogue", { characterId, targetId });
  },

  // 续接一轮（玩家说一句 → 玩家原文轮 + NPC 回话轮）。4xx 时返回结构化 { ok:false, code }，不抛。
  async playerDialogueSay(
    conversationId: string,
    characterId: string,
    message: string,
  ): Promise<{
    ok: boolean;
    code?: string;
    conversationId?: string;
    turns?: { speaker: string; content: string }[];
    events?: SimulationEvent[];
    done?: boolean;
  }> {
    const res = await fetch(`${API_BASE}/player-dialogue/say`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversationId, characterId, message }),
    });
    return res.json().catch(() => ({ ok: false, code: "parse_error" }));
  },

  // 收尾（写记忆 + 删会话，幂等）。不抛；网络/解析失败返回 { ok:false }。
  async playerDialogueEnd(
    conversationId: string,
  ): Promise<{ ok: boolean; done?: boolean; code?: string }> {
    const res = await fetch(`${API_BASE}/player-dialogue/end`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversationId }),
    });
    return res.json().catch(() => ({ ok: false, code: "parse_error" }));
  },

  // 多地图（WX-MAP-REQ-005）
  getMaps(): Promise<import("../../types/api").MultiMapInfo> {
    return fetchJSON("/maps");
  },

  travel(
    characterId: string,
    toMapId: string,
    viaPortal?: boolean,
  ): Promise<{ ok: boolean; fromMapId: string | null; toMapId: string; landing?: { x: number; y: number }; location?: string; error?: string }> {
    return postJSON("/travel", { characterId, toMapId, viaPortal });
  },

  // --- 经济系统（Phase 3 / WX-ECON-REQ-004/005/008）---

  getVendor(npcId: string, buyerId?: string): Promise<import("../../types/api").VendorInfo> {
    const q = buyerId ? `?buyerId=${encodeURIComponent(buyerId)}` : "";
    return fetchJSON(`/vendor/${encodeURIComponent(npcId)}${q}`);
  },

  getInventory(characterId: string): Promise<import("../../types/api").InventoryInfo> {
    return fetchJSON(`/inventory/${encodeURIComponent(characterId)}`);
  },

  // 声望（Phase 8 / WX-REP-REQ-005/006）：holder 对 toward 的层级 + 分值（缺省 0/中立）。
  getReputation(
    holderId: string,
    towardId: string,
  ): Promise<import("../../types/api").ReputationInfo & { holderId: string; towardId: string }> {
    return fetchJSON(`/reputation?holderId=${encodeURIComponent(holderId)}&towardId=${encodeURIComponent(towardId)}`);
  },

  // buy/sell 在 4xx 时也返回结构化 { ok:false, code }，便于面板提示（不抛通用错误）。
  async buy(buyerId: string, npcId: string, goodId: string, qty = 1): Promise<import("../../types/api").BuyResult> {
    const res = await fetch(`${API_BASE}/buy`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ buyerId, npcId, goodId, qty }),
    });
    return res.json().catch(() => ({ ok: false, code: "parse_error", error: `HTTP ${res.status}` }));
  },

  async sell(sellerId: string, npcId: string, itemName: string, itemKind: string, qty = 1): Promise<import("../../types/api").BuyResult> {
    const res = await fetch(`${API_BASE}/sell`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sellerId, npcId, itemName, itemKind, qty }),
    });
    return res.json().catch(() => ({ ok: false, code: "parse_error", error: `HTTP ${res.status}` }));
  },

  // --- 任务（Phase 7 / WX-QUEST-REQ-006）---
  getQuests(characterId: string): Promise<import("../../types/api").QuestListResult> {
    return fetchJSON(`/quests?characterId=${encodeURIComponent(characterId)}`);
  },

  async acceptQuest(questId: string, characterId: string): Promise<import("../../types/api").QuestActionResult> {
    const res = await fetch(`${API_BASE}/quest/accept`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ questId, characterId }),
    });
    return res.json().catch(() => ({ ok: false, code: "parse_error", error: `HTTP ${res.status}` }));
  },

  async completeQuest(questId: string, characterId: string): Promise<import("../../types/api").QuestActionResult> {
    const res = await fetch(`${API_BASE}/quest/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ questId, characterId }),
    });
    return res.json().catch(() => ({ ok: false, code: "parse_error", error: `HTTP ${res.status}` }));
  },

  // --- 玩家数值与需求（Phase 4 / WX-NEED-REQ-002/003）---

  getNeeds(characterId: string): Promise<import("../../types/api").NeedsInfo> {
    return fetchJSON(`/needs/${encodeURIComponent(characterId)}`);
  },

  async useItem(characterId: string, itemName: string, itemKind: string): Promise<import("../../types/api").UseItemResult> {
    const res = await fetch(`${API_BASE}/use-item`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ characterId, itemName, itemKind }),
    });
    return res.json().catch(() => ({ ok: false, code: "parse_error", error: `HTTP ${res.status}` }));
  },

  // 战斗（Phase 10 / WX-COMBAT-REQ-002/004）：被控攻击者对在场目标发起一次攻击。
  async attack(attackerId: string, targetId: string): Promise<import("../../types/api").AttackResult> {
    const res = await fetch(`${API_BASE}/attack`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ attackerId, targetId }),
    });
    return res.json().catch(() => ({ ok: false, code: "parse_error", error: `HTTP ${res.status}` }));
  },

  async createWorld(params: {
    prompt: string;
    sizeK: CreateJobSizeK;
    keepArtifacts?: boolean;
  }): Promise<{ ok: boolean; jobId: string }> {
    const res = await fetch(`${API_BASE}/worlds/create`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    });
    if (res.status === 409) {
      const body = await res.json().catch(() => ({} as Record<string, unknown>));
      throw new JobConflictError(
        typeof body.error === "string" ? body.error : "Generation already running",
        typeof body.activeJobId === "string" ? body.activeJobId : "",
      );
    }
    if (!res.ok) {
      let detail = "";
      try {
        const body = await res.json();
        detail = body.error ? `: ${body.error}` : "";
      } catch {
        // Ignore.
      }
      throw new Error(`API ${res.status}${detail}`);
    }
    return res.json();
  },

  getCurrentJob(): Promise<{ jobId: string | null; snapshot?: CreateJobSnapshot }> {
    return fetchJSON("/worlds/jobs/current");
  },

  getJobStatus(jobId: string): Promise<CreateJobSnapshot> {
    return fetchJSON(`/worlds/jobs/${encodeURIComponent(jobId)}`);
  },

  cancelCreateWorld(jobId: string): Promise<{ ok: boolean }> {
    return postJSON(`/worlds/jobs/${encodeURIComponent(jobId)}/cancel`);
  },

  subscribeJobEvents(
    jobId: string,
    onEvent: (event: CreateJobEvent) => void,
    onError?: (event: Event) => void,
  ): () => void {
    const url = `${API_BASE}/worlds/jobs/${encodeURIComponent(jobId)}/events`;
    const source = new EventSource(url);
    source.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(msg.data) as CreateJobEvent;
        onEvent(parsed);
      } catch (err) {
        console.warn("[api-client] Failed to parse job event:", err);
      }
    };
    if (onError) {
      source.onerror = onError;
    }
    return () => {
      source.close();
    };
  },

  deleteWorld(worldId: string): Promise<{ ok: boolean; deletedWorldId: string }> {
    return deleteJSON(`/world/worlds/${encodeURIComponent(worldId)}`);
  },

  // --- Timeline APIs ---

  getTimelines(): Promise<{ timelines: TimelineMeta[]; currentTimelineId: string | null }> {
    return fetchJSON("/timelines");
  },

  getCurrentTimeline(): Promise<{ timeline: TimelineMeta }> {
    return fetchJSON("/timelines/current");
  },

  createNewTimeline(): Promise<{ ok: boolean; timelineId: string }> {
    return postJSON("/timelines");
  },

  loadTimeline(timelineId: string): Promise<{ ok: boolean }> {
    return postJSON(`/timelines/${encodeURIComponent(timelineId)}/load`);
  },

  deleteTimeline(timelineId: string): Promise<{ ok: boolean }> {
    return deleteJSON(`/timelines/${encodeURIComponent(timelineId)}`);
  },

  getTimelineEvents(timelineId: string): Promise<{ frames: TimelineFrame[] }> {
    return fetchJSON(`/timelines/${encodeURIComponent(timelineId)}/events`);
  },

  getAllTimelinesGrouped(): Promise<{
    groups: TimelineWithWorld[];
    currentTimelineId: string | null;
  }> {
    return fetchJSON("/timelines/all");
  },

  deleteTimelineFromWorld(
    worldId: string,
    timelineId: string,
  ): Promise<{ ok: boolean }> {
    return deleteJSON(
      `/timelines/world/${encodeURIComponent(worldId)}/${encodeURIComponent(timelineId)}`,
    );
  },
};
