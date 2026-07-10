import fs from "node:fs";
import path from "node:path";
import type { WorldConfig, CharacterProfile, SceneConfig } from "../types/index.js";
import type { IconicCues, CanonicalRefs, CharacterAnchor, PersonaCard } from "../types/character.js";
import type { QuestDraft } from "../types/quest.js";

let worldDir: string | null = null;
let cachedWorldConfig: WorldConfig | null = null;
let cachedCharacterProfiles: CharacterProfile[] | null = null;
let cachedPromptTemplates: Map<string, string> = new Map();
let cachedSceneConfig: SceneConfig | null = null;
// undefined = 未加载过；null = 加载过但无 quests.json（与"未加载"区分开，避免每次都重新探测文件）。
let cachedMainQuestChain: QuestDraft[] | null | undefined = undefined;

const CONFIGS_DIR = fs.existsSync(path.resolve("configs"))
  ? path.resolve("configs")
  : path.resolve("../configs");

export function setWorldDir(dir: string): void {
  worldDir = dir;
  reloadConfigs();
}

export function getWorldDir(): string | null {
  return worldDir;
}

export function loadWorldConfig(): WorldConfig {
  if (cachedWorldConfig) return cachedWorldConfig;

  const candidates = [
    worldDir ? path.join(worldDir, "world.json") : null,
    worldDir ? path.join(worldDir, "config", "world.json") : null,
    path.join(CONFIGS_DIR, "world.json"),
  ].filter(Boolean) as string[];

  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, "utf-8");
      cachedWorldConfig = JSON.parse(raw) as WorldConfig;
      return cachedWorldConfig;
    }
  }
  throw new Error("world.json not found");
}

export function loadCharacterProfiles(): CharacterProfile[] {
  if (cachedCharacterProfiles) return cachedCharacterProfiles;

  const candidates = [
    worldDir ? path.join(worldDir, "config", "characters") : null,
    worldDir ? path.join(worldDir, "characters") : null,
    path.join(CONFIGS_DIR, "characters"),
  ].filter(Boolean) as string[];

  const personaCards = loadPersonaCards();

  for (const dir of candidates) {
    if (fs.existsSync(dir!)) {
      const files = fs.readdirSync(dir!).filter((f) => f.endsWith(".json"));
      cachedCharacterProfiles = files
        .map((f) => {
        const raw = fs.readFileSync(path.join(dir!, f), "utf-8");
          return normalizeCharacterProfile(JSON.parse(raw), personaCards);
        })
        .filter(Boolean) as CharacterProfile[];
      if (cachedCharacterProfiles.length > 0) {
      return cachedCharacterProfiles;
      }
    }
  }
  throw new Error("Characters directory not found");
}

/** WX-ADDCHAR-REQ-002（spec/032 §2）—— `characters-index.json` 里一条记录的形状。 */
export interface CharacterIndexEntry {
  id: string;
  name: string;
  mapId: string | null;
}

function charactersIndexPath(worldDir: string): string {
  return path.join(worldDir, "config", "characters", "characters-index.json");
}

/**
 * 读 `<worldDir>/config/characters/characters-index.json`（造世界生成器落盘的
 * `[{id,name,mapId}]` 形状，如 `output/worlds/lotr-gate/config/characters/characters-index.json`）。
 * 文件不存在/解析失败/形状不是数组 → 空数组，不抛（旧世界/手写 fixture 没有这个文件很正常，
 * `writeCharacterProfile` 据此从零新建）。
 */
export function readCharactersIndex(worldDir: string): CharacterIndexEntry[] {
  const filePath = charactersIndexPath(worldDir);
  if (!fs.existsSync(filePath)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, "utf-8")) as unknown;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((e): e is Record<string, unknown> => !!e && typeof e === "object")
      .map((e) => ({
        id: typeof e.id === "string" ? e.id : "",
        name: typeof e.name === "string" ? e.name : "",
        mapId: typeof e.mapId === "string" ? e.mapId : null,
      }))
      .filter((e) => e.id.length > 0);
  } catch {
    // 损坏的 JSON → 视为无索引，不抛（与 loadRelationshipSeed 同款优雅降级）。
    return [];
  }
}

/**
 * WX-ADDCHAR-REQ-002（spec/032 §2）—— 落盘运行时新增的角色：写
 * `config/characters/<id>.json`，并原子式（读出、去重 push、整体写回）更新
 * `config/characters-index.json`。不改动任何既有角色文件（只追加，AC-002d 回归断言）。
 * 纯 I/O，不做人设/势力校验（校验已在 character-expand.ts / CharacterManager.addProfile 完成）。
 */
export function writeCharacterProfile(worldDir: string, profile: CharacterProfile): void {
  const charDir = path.join(worldDir, "config", "characters");
  fs.mkdirSync(charDir, { recursive: true });
  fs.writeFileSync(
    path.join(charDir, `${profile.id}.json`),
    JSON.stringify(profile, null, 2),
    "utf-8",
  );

  const index = readCharactersIndex(worldDir);
  const withoutSelf = index.filter((e) => e.id !== profile.id);
  withoutSelf.push({ id: profile.id, name: profile.name, mapId: profile.mapId ?? null });
  fs.writeFileSync(
    charactersIndexPath(worldDir),
    JSON.stringify(withoutSelf, null, 2),
    "utf-8",
  );
}

/**
 * WX-FLAVOR-REQ-002 — 可选 `<worldDir>/config/personas.json`：
 * `{ npcId: PersonaCard }`。文件不存在/解析失败/结构不是普通对象 → 返回空 Map，
 * 不抛、不影响现状行为（现状 = 完全没有 personas.json 时的样子）。
 */
function loadPersonaCards(): Map<string, PersonaCard> {
  const candidates = [
    worldDir ? path.join(worldDir, "config", "personas.json") : null,
    worldDir ? path.join(worldDir, "personas.json") : null,
    path.join(CONFIGS_DIR, "personas.json"),
  ].filter(Boolean) as string[];

  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, "utf-8"));
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return new Map();
      const map = new Map<string, PersonaCard>();
      for (const [npcId, card] of Object.entries(raw as Record<string, unknown>)) {
        const normalized = normalizePersonaCard(card);
        if (normalized) map.set(npcId, normalized);
      }
      return map;
    } catch {
      // 解析失败（损坏的 JSON）→ 视为无 personas.json，不抛，保留现状行为。
      return new Map();
    }
  }
  return new Map();
}

function normalizePersonaCard(raw: unknown): PersonaCard | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const speakingStyle = typeof r.speakingStyle === "string" ? r.speakingStyle.trim() : "";
  const catchphrases = toStringArray(r.catchphrases);
  const concerns = toStringArray(r.concerns);
  const cyberpunkTraits =
    typeof r.cyberpunkTraits === "string" ? r.cyberpunkTraits.trim() : "";

  if (!speakingStyle && catchphrases.length === 0 && concerns.length === 0 && !cyberpunkTraits) {
    return undefined;
  }

  return {
    speakingStyle: speakingStyle || undefined,
    catchphrases,
    concerns,
    cyberpunkTraits: cyberpunkTraits || undefined,
  };
}

export function loadSceneConfig(): SceneConfig {
  if (cachedSceneConfig) return cachedSceneConfig;

  const wc = loadWorldConfig();
  let sceneFromFile: Record<string, unknown> | null = null;

  const candidates = [
    worldDir ? path.join(worldDir, "scene.json") : null,
    worldDir ? path.join(worldDir, "config", "scene.json") : null,
    path.join(CONFIGS_DIR, "scene.json"),
  ].filter(Boolean) as string[];

  for (const filePath of candidates) {
    if (fs.existsSync(filePath!)) {
      const raw = fs.readFileSync(filePath!, "utf-8");
      sceneFromFile = JSON.parse(raw) as Record<string, unknown>;
      break;
    }
  }

  const worldScene =
    wc.scene && typeof wc.scene === "object"
      ? (wc.scene as unknown as Record<string, unknown>)
      : null;
  const mergedScene = {
    ...(sceneFromFile ?? {}),
    ...(worldScene ?? {}),
    multiDay: {
      ...((sceneFromFile?.multiDay as Record<string, unknown> | undefined) ?? {}),
      ...((worldScene?.multiDay as Record<string, unknown> | undefined) ?? {}),
    },
  };

  cachedSceneConfig = normalizeSceneConfig(mergedScene);
  return cachedSceneConfig;
}

/**
 * WX-STORY-REQ-003 — 读 `config/quests.json`（`config-generator.mjs` 落盘的
 * `{ mainQuestChain: QuestDraft[] }` 形状，镜像 `world.json`/characters 的加载模式）。
 * 文件不存在 / JSON.parse 失败 / 形状不含 `mainQuestChain` 数组 → 返回 `null`，绝不抛错
 * （旧世界/手写 fixture 没有此文件是完全正常的情况）。
 */
export function loadMainQuestChain(): QuestDraft[] | null {
  if (cachedMainQuestChain !== undefined) return cachedMainQuestChain;

  const candidates = [
    worldDir ? path.join(worldDir, "config", "quests.json") : null,
    worldDir ? path.join(worldDir, "quests.json") : null,
    path.join(CONFIGS_DIR, "quests.json"),
  ].filter(Boolean) as string[];

  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, "utf-8"));
      if (!raw || typeof raw !== "object" || !Array.isArray((raw as { mainQuestChain?: unknown }).mainQuestChain)) {
        cachedMainQuestChain = null;
        return cachedMainQuestChain;
      }
      cachedMainQuestChain = (raw as { mainQuestChain: QuestDraft[] }).mainQuestChain;
      return cachedMainQuestChain;
    } catch {
      // 解析失败（损坏的 JSON）→ 视为无 quests.json，不抛，优雅降级。
      cachedMainQuestChain = null;
      return cachedMainQuestChain;
    }
  }
  cachedMainQuestChain = null;
  return cachedMainQuestChain;
}

export function loadPromptTemplate(name: string): string {
  if (cachedPromptTemplates.has(name)) return cachedPromptTemplates.get(name)!;
  const filePath = path.join(CONFIGS_DIR, "prompts", `${name}.md`);
  const content = fs.readFileSync(filePath, "utf-8");
  cachedPromptTemplates.set(name, content);
  return content;
}

export function reloadConfigs(): void {
  cachedWorldConfig = null;
  cachedCharacterProfiles = null;
  cachedSceneConfig = null;
  cachedMainQuestChain = undefined;
  cachedPromptTemplates.clear();
}

/**
 * WX-ADDCHAR-REQ-003（spec/032 §3）—— 导出既有的规整/校验逻辑，让运行时新增角色
 * （`POST /api/characters`）能用与"重启后从磁盘加载"完全同一套规整规则构造内存态
 * `CharacterProfile`，保证 addProfile() 当时的内存对象与之后 loadCharacterProfiles()
 * 重新读盘得到的对象字段一致（AC-002b："重新 loadCharacterProfiles() 能读到新角色"）。
 * 此前为模块私有函数，只被 loadCharacterProfiles() 调用；导出不改变其行为。
 */
export function normalizeCharacterProfile(
  raw: any,
  personaCards?: Map<string, PersonaCard>,
): CharacterProfile | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !raw.id || !raw.name) {
    return null;
  }

  const startLocation = normalizeStartLocation(raw.startPosition);
  const socialStyle = normalizeSocialStyle(raw.socialStyle);
  const extraversionLevel = normalizeExtraversionLevel(raw.extraversionLevel, socialStyle);
  const intuitionLevel = normalizeIntuitionLevel(raw.intuitionLevel, raw);

  // WX-FLAVOR-REQ-002 — personas.json 里该 NPC 的润色卡（若有）。存在时其 speakingStyle
  // 优先于档案素体字段；文件/该 NPC 条目缺失 → undefined，speakingStyle 走原有优先级
  // （现状行为字节不变）。
  const personaCard = personaCards?.get(raw.id);

  return {
    id: raw.id,
    name: raw.name,
    role: raw.role || "NPC",
    nickname: raw.nickname || raw.name,
    startPosition: startLocation,
    mapId: typeof raw.mapId === "string" && raw.mapId ? raw.mapId : null,
    // WX-LOC-REQ-003 — optional home/work mainAreaPoint id; undefined (not null) when absent so
    // downstream resolvers can tell "not provided" apart from "explicitly cleared" (spec/025 §3).
    homePointId: typeof raw.homePointId === "string" && raw.homePointId ? raw.homePointId : undefined,
    workPointId: typeof raw.workPointId === "string" && raw.workPointId ? raw.workPointId : undefined,
    backstory: typeof raw.backstory === "string" ? raw.backstory : undefined,
    appearanceHint:
      typeof raw.appearanceHint === "string" && raw.appearanceHint.trim()
        ? raw.appearanceHint.trim()
        : undefined,
    coreMotivation: raw.coreMotivation || raw.motivation || raw.role || "在这个世界中过好自己的生活",
    coreValues: Array.isArray(raw.coreValues) ? raw.coreValues : [],
    speakingStyle:
      personaCard?.speakingStyle ||
      raw.speakingStyle ||
      (typeof raw.socialStyle === "string" ? raw.socialStyle : "") ||
      raw.personality ||
      "自然、贴近角色设定",
    fears: Array.isArray(raw.fears) ? raw.fears : [],
    preferredLocations: Array.isArray(raw.preferredLocations)
      ? raw.preferredLocations
      : [startLocation],
    preferredActivities: Array.isArray(raw.preferredActivities) ? raw.preferredActivities : [],
    socialStyle,
    extraversionLevel,
    intuitionLevel,
    skills: Array.isArray(raw.skills) ? raw.skills : [],
    writeDiary: raw.writeDiary ?? true,
    fourthWallCandidate: raw.fourthWallCandidate ?? false,
    tags: Array.isArray(raw.tags) ? raw.tags : [],
    initialMemories: normalizeInitialMemories(raw.initialMemories, startLocation),
    anchor: normalizeAnchor(raw.anchor),
    iconicCues: normalizeIconicCues(raw.iconicCues),
    canonicalRefs: normalizeCanonicalRefs(raw.canonicalRefs),
    personaCard,
    // WX-STORY-REQ-002/004 — 势力标签 + 结构化个人目标：由 config-generator.mjs（单图管线）/
    // generators/worldgen/narrative.mjs（链路 C 网格管线）写入角色配置 JSON 的可选字段。
    // 缺失（旧世界/手写 fixture）时保持 undefined，向后兼容现状行为字节不变。
    faction: typeof raw.faction === "string" && raw.faction ? raw.faction : undefined,
    personalGoal: normalizePersonalGoal(raw.personalGoal),
    // WX-TRAIT-REQ-001 — 性格特质：数组且元素均为非空字符串则保留，否则回退 `[]`
    // （镜像 faction/personalGoal 字段的读取写法；WX-TRAIT-AC-001d 向后兼容——旧角色档案
    // 无此字段时读出为 `[]`，不抛错）。
    traits: normalizeTraits(raw.traits),
  };
}

function normalizeTraits(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((t): t is string => typeof t === "string" && t.length > 0);
}

function normalizePersonalGoal(raw: unknown): CharacterProfile["personalGoal"] {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const text = typeof r.text === "string" ? r.text : "";
  const type = r.type;
  if (!text || (type !== "fetch" && type !== "deliver" && type !== "talk")) return undefined;
  const goal: NonNullable<CharacterProfile["personalGoal"]> = { text, type };
  if (typeof r.itemName === "string" && r.itemName) goal.itemName = r.itemName;
  if (typeof r.targetId === "string" && r.targetId) goal.targetId = r.targetId;
  return goal;
}

function normalizeAnchor(raw: unknown): CharacterAnchor | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const type = r.type;
  const targetId = r.targetId;
  if ((type === "region" || type === "element") && typeof targetId === "string" && targetId.length > 0) {
    return { type, targetId };
  }
  return undefined;
}

function normalizeIconicCues(raw: unknown): IconicCues | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const speechQuirks = toStringArray(r.speechQuirks);
  const catchphrases = toStringArray(r.catchphrases).slice(0, 2);
  const behavioralTics = toStringArray(r.behavioralTics);
  if (speechQuirks.length === 0 && catchphrases.length === 0 && behavioralTics.length === 0) {
    return undefined;
  }
  return { speechQuirks, catchphrases, behavioralTics };
}

function normalizeCanonicalRefs(raw: unknown): CanonicalRefs | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const source = typeof r.source === "string" ? r.source.trim() : "";
  const keyRelationships = toStringArray(r.keyRelationships);
  const signatureMoments = toStringArray(r.signatureMoments).slice(0, 2);
  if (!source && keyRelationships.length === 0 && signatureMoments.length === 0) {
    return undefined;
  }
  return {
    source: source || undefined,
    keyRelationships,
    signatureMoments,
  };
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .filter((v) => v.length > 0);
}

function normalizeStartLocation(startPosition: unknown): string {
  if (typeof startPosition === "string" && startPosition) {
    return startPosition;
  }
  if (
    startPosition &&
    typeof startPosition === "object" &&
    "locationId" in startPosition &&
    typeof (startPosition as { locationId?: unknown }).locationId === "string"
  ) {
    return (startPosition as { locationId: string }).locationId;
  }
  return "main_area";
}

function normalizeSocialStyle(value: unknown): CharacterProfile["socialStyle"] {
  const text = typeof value === "string" ? value.toLowerCase() : "";
  if (text.includes("introvert_selective") || text.includes("selective")) {
    return "introvert_selective";
  }
  if (text.includes("introvert") || text.includes("内向")) {
    return "introvert";
  }
  if (text.includes("ambivert") || text.includes("中间") || text.includes("外冷内热")) {
    return "introvert_selective";
  }
  return "extrovert";
}

function normalizeExtraversionLevel(
  value: unknown,
  socialStyle: CharacterProfile["socialStyle"],
): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.min(1, value));
  }

  switch (socialStyle) {
    case "extrovert":
      return 0.8;
    case "introvert_selective":
      return 0.55;
    case "introvert":
    default:
      return 0.25;
  }
}

function normalizeIntuitionLevel(value: unknown, raw: any): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.min(1, value));
  }

  const traitsText = Array.isArray(raw?.traits) ? raw.traits.join(" ") : "";
  const haystack = `${raw?.personality || ""} ${traitsText}`.toLowerCase();
  if (
    haystack.includes("好奇") ||
    haystack.includes("curious") ||
    haystack.includes("creative") ||
    haystack.includes("创意")
  ) {
    return 0.7;
  }
  return 0.5;
}

function normalizeInitialMemories(
  initialMemories: unknown,
  startLocation: string,
): CharacterProfile["initialMemories"] {
  if (!Array.isArray(initialMemories)) return [];

  return initialMemories
    .filter((item) => item && typeof item === "object" && typeof item.content === "string")
    .map((item: any) => ({
      type: item.type || "reflection",
      content: item.content,
      importance: typeof item.importance === "number" ? item.importance : 6,
      emotionalValence:
        typeof item.emotionalValence === "number" ? item.emotionalValence : 0,
      emotionalIntensity:
        typeof item.emotionalIntensity === "number" ? item.emotionalIntensity : 1,
      relatedCharacters: Array.isArray(item.relatedCharacters) ? item.relatedCharacters : [],
      relatedLocation:
        typeof item.relatedLocation === "string" ? item.relatedLocation : startLocation,
      relatedObjects: Array.isArray(item.relatedObjects) ? item.relatedObjects : [],
      tags: Array.isArray(item.tags) ? item.tags : [],
    }));
}

function normalizeSceneConfig(raw: Record<string, unknown> | null | undefined): SceneConfig {
  const sceneType = raw?.sceneType === "open" ? "open" : "closed";
  const startTime = typeof raw?.startTime === "string" && raw.startTime ? raw.startTime : "08:00";
  const tickDurationMinutes =
    typeof raw?.tickDurationMinutes === "number" && Number.isFinite(raw.tickDurationMinutes)
      ? Math.max(1, Math.floor(raw.tickDurationMinutes))
      : 15;

  let maxTicks: number | null = null;
  if (sceneType === "open") {
    if (typeof raw?.maxTicks === "number" && Number.isFinite(raw.maxTicks)) {
      maxTicks = Math.max(1, Math.floor(raw.maxTicks));
    } else if (typeof raw?.endTime === "string" && raw.endTime) {
      maxTicks = deriveTicksFromTimeRange(startTime, raw.endTime as string, tickDurationMinutes);
    } else {
      maxTicks = Math.round((12 * 60) / tickDurationMinutes);
    }
  }

  return {
    sceneType,
    startTime,
    tickDurationMinutes,
    maxTicks,
    displayFormat:
      raw?.displayFormat === "ancient_chinese" || raw?.displayFormat === "fantasy"
        ? raw.displayFormat
        : "modern",
    description: typeof raw?.description === "string" ? raw.description : "",
    multiDay: normalizeMultiDay(raw?.multiDay, startTime, maxTicks, sceneType),
  };
}

function normalizeMultiDay(
  raw: unknown,
  startTime: string,
  _maxTicks: number | null,
  sceneType: SceneConfig["sceneType"],
): SceneConfig["multiDay"] {
  const data = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const enabled = sceneType === "open";
  const nextDayStartTime = sceneType === "open" ? startTime : "00:00";

  return {
    enabled,
    endOfDayText:
      typeof data.endOfDayText === "string" ? data.endOfDayText : "",
    newDayText:
      typeof data.newDayText === "string" ? data.newDayText : (typeof data.dayTransitionText === "string" ? data.dayTransitionText : ""),
    nextDayStartTime:
      typeof data.nextDayStartTime === "string" && data.nextDayStartTime
        ? data.nextDayStartTime
        : nextDayStartTime,
  };
}

function deriveTicksFromTimeRange(
  startTime: string,
  endTime: string,
  tickDurationMinutes: number,
): number {
  const startMinutes = parseTimeToMinutes(startTime);
  const endMinutes = parseTimeToMinutes(endTime);
  const diffMinutes = (endMinutes - startMinutes + 24 * 60) % (24 * 60);
  const windowMinutes = diffMinutes === 0 ? 24 * 60 : diffMinutes;
  return Math.max(1, Math.round(windowMinutes / tickDurationMinutes));
}

function parseTimeToMinutes(value: string): number {
  const [h, m] = value.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return ((h * 60 + m) % (24 * 60) + 24 * 60) % (24 * 60);
}
