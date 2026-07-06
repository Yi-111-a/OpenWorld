import { loadPromptTemplate } from "../utils/config-loader.js";
import {
  tickToSceneTimeWithPeriod,
  getSceneEndingHint,
} from "../utils/time-helpers.js";
import { TRAIT_LIBRARY } from "../core/trait-library.js";
import type {
  CharacterProfile,
  CharacterState,
  GameTime,
  Perception,
  PersonaCard,
} from "../types/index.js";

export interface Message {
  role: "system" | "user" | "assistant";
  content: string;
}

/**
 * WX-FLAVOR-REQ-003 — 地点卡：由（未来接线的）地点系统 provider 产出，供对话 prompt 注入
 * 一行"你现在在【name】——purpose"。`null` = provider 判断当前无卡可用（不注入任何行）。
 */
export interface LocationCard {
  name: string;
  purpose: string;
  owner?: string;
}

const TEMPLATE_NAMES = [
  "reactive-decision",
  "dialogue",
  "dialogue-turn",
  "dialogue-turn-speaker",
  "dialogue-finalize",
  "diary",
  "memory-eval",
  "micro-reflection",
  "reflection",
  "sandbox-chat",
];

let initialized = false;

const ENGLISH_LANG_HINT =
  "\n\n[LANGUAGE] This world uses English. ALL your output — dialogue lines, action labels, inner monologue, reasoning, memory summaries, and every other user-visible string — MUST be written in English.";

export class PromptBuilder {
  private contentLanguage: "zh" | "en" = "zh";

  /**
   * WX-FLAVOR-REQ-001 — 世界观来源（worldSocialContext/worldDescription/originalPrompt），
   * 由 `app-context.ts` 在构造世界时注入（镜像 `setContentLanguage` 的接线方式），使
   * `buildDiaryMessages`/`buildReflectionMessages` 等不接受显式 `worldSocialContext` 参数的
   * 调用方也能拿到世界观卡，而不必改动 `simulation-engine.ts`（禁区）。未调用
   * `setWorldviewSource` 时三者均为空 → `buildWorldviewCard` 返回空字符串，现状行为不变。
   */
  private worldviewSource: {
    worldSocialContext?: string;
    worldDescription?: string;
    originalPrompt?: string;
  } = {};

  initialize(): void {
    for (const name of TEMPLATE_NAMES) {
      loadPromptTemplate(name);
    }
    initialized = true;
  }

  setContentLanguage(lang: "zh" | "en"): void {
    this.contentLanguage = lang;
  }

  setWorldviewSource(source: {
    worldSocialContext?: string;
    worldDescription?: string;
    originalPrompt?: string;
  }): void {
    this.worldviewSource = source;
  }

  private resolveWorldviewCard(explicit?: {
    worldSocialContext?: string;
    worldDescription?: string;
    originalPrompt?: string;
  }): string {
    return buildWorldviewCard({
      worldSocialContext: explicit?.worldSocialContext ?? this.worldviewSource.worldSocialContext,
      worldDescription: explicit?.worldDescription ?? this.worldviewSource.worldDescription,
      originalPrompt: explicit?.originalPrompt ?? this.worldviewSource.originalPrompt,
    });
  }

  build(templateName: string, variables: Record<string, string>): string {
    const template = loadPromptTemplate(templateName);
    let result = template.replace(/\{\{(\w+)\}\}/g, (_match, key) => {
      return variables[key] ?? `{{${key}}}`;
    });
    if (this.contentLanguage === "en") {
      result += ENGLISH_LANG_HINT;
    }
    return result;
  }

  buildReactiveDecisionMessages(params: {
    profile: CharacterProfile;
    state: CharacterState;
    gameTime: GameTime;
    perception: Perception;
    relevantMemories: string;
    actionMenu: string;
    currentFocus?: string;
    worldSocialContext?: string;
    worldDescription?: string;
    originalPrompt?: string;
  }): Message[] {
    const { profile, state, gameTime, perception } = params;

    const emotionLabel = getEmotionLabelSimple(
      state.emotionValence,
      state.emotionArousal,
    );
    const timeString = tickToSceneTimeWithPeriod(gameTime.tick);

    const perceptionText = formatPerception(perception);

    const sceneEndingHint = getSceneEndingHint(gameTime.tick);

    const content = this.build("reactive-decision", {
      name: profile.name,
      role: profile.role,
      speakingStyle: profile.speakingStyle,
      day: String(gameTime.day),
      timeString,
      sceneEndingHint,
      currentLocation: perception.currentLocation,
      emotionLabel,
      currentFocus: params.currentFocus || "",
      worldSocialContext: formatWorldSocialContext(params.worldSocialContext),
      worldviewCard: this.resolveWorldviewCard(params),
      perceptionText,
      relevantMemories: params.relevantMemories || "（无相关记忆）",
      actionMenu: params.actionMenu,
      iconicCuesBlock: formatIconicCuesBlock(profile),
      personaCardBlock: formatPersonaCardBlock(profile.personaCard),
    });

    return [{ role: "user", content }];
  }

  buildDialogueMessages(params: {
    participants: {
      profile: CharacterProfile;
      state: CharacterState;
      memoriesAboutOther: string;
    }[];
    location: string;
    initiatorId: string;
    initiatorMotivation: string;
    gameTime: GameTime;
    worldSocialContext?: string;
    worldDescription?: string;
    originalPrompt?: string;
  }): Message[] {
    const { participants, location, initiatorId, gameTime } = params;

    const a = participants.find((p) => p.profile.id === initiatorId)!;
    const b = participants.find((p) => p.profile.id !== initiatorId)!;

    const timeString = tickToSceneTimeWithPeriod(gameTime.tick);

    const content = this.build("dialogue", {
      nameA: a.profile.name,
      roleA: a.profile.role,
      styleA: a.profile.speakingStyle,
      emotionA: getEmotionLabelSimple(
        a.state.emotionValence,
        a.state.emotionArousal,
      ),
      memoriesAaboutB: a.memoriesAboutOther || "（无）",
      motivation: params.initiatorMotivation,

      nameB: b.profile.name,
      roleB: b.profile.role,
      styleB: b.profile.speakingStyle,
      emotionB: getEmotionLabelSimple(
        b.state.emotionValence,
        b.state.emotionArousal,
      ),
      memoriesBaboutA: b.memoriesAboutOther || "（无）",

      worldSocialContext: formatWorldSocialContext(params.worldSocialContext),
      worldviewCard: this.resolveWorldviewCard(params),
      location,
      day: String(gameTime.day),
      timeString,
    });

    return [{ role: "user", content }];
  }

  buildDialogueTurnMessages(params: {
    participants: {
      profile: CharacterProfile;
      state: CharacterState;
      memoriesAboutOther: string;
    }[];
    location: string;
    initiatorId: string;
    initiatorMotivation: string;
    gameTime: GameTime;
    transcript: { speaker: string; content: string }[];
    nextSpeaker: string;
    totalTurns: number;
    hearsayA?: string;
    hearsayB?: string;
    worldSocialContext?: string;
    worldDescription?: string;
    originalPrompt?: string;
    knownCharacters?: string;
    knownLocations?: string;
    locationCard?: LocationCard;
    /**
     * WX-MOOD-REQ-002（spec/031 §4）—— 由调用方预先算好的"该方 mood 是否低于 minor 阈值"，
     * 键为 characterId。省略/该 id 不在其中 → 视为 false（既有调用点未传入时行为不变，
     * WX-MOOD-AC-002f）。
     */
    moodBelowMinor?: Record<string, boolean>;
  }): Message[] {
    const { participants, location, initiatorId, gameTime } = params;

    const a = participants.find((p) => p.profile.id === initiatorId)!;
    const b = participants.find((p) => p.profile.id !== initiatorId)!;
    const nextSpeakerProfile = participants.find(
      (p) => p.profile.id === params.nextSpeaker,
    )?.profile;
    const timeString = tickToSceneTimeWithPeriod(gameTime.tick);
    const sceneEndingHint = getSceneEndingHint(gameTime.tick);

    const content = this.build("dialogue-turn", {
      nameA: a.profile.name,
      idA: a.profile.id,
      roleA: a.profile.role,
      styleA: a.profile.speakingStyle,
      emotionA: getEmotionLabelSimple(
        a.state.emotionValence,
        a.state.emotionArousal,
      ),
      memoriesAaboutB: a.memoriesAboutOther || "（无）",
      hearsayA: params.hearsayA || "（无）",
      motivation: params.initiatorMotivation,

      nameB: b.profile.name,
      idB: b.profile.id,
      roleB: b.profile.role,
      styleB: b.profile.speakingStyle,
      emotionB: getEmotionLabelSimple(
        b.state.emotionValence,
        b.state.emotionArousal,
      ),
      memoriesBaboutA: b.memoriesAboutOther || "（无）",
      hearsayB: params.hearsayB || "（无）",

      worldSocialContext: formatWorldSocialContext(params.worldSocialContext),
      worldviewCard: this.resolveWorldviewCard(params),
      location,
      day: String(gameTime.day),
      timeString,
      sceneEndingHint,
      transcript: formatTranscript(params.transcript),
      nextSpeakerId: params.nextSpeaker,
      nextSpeakerName: nextSpeakerProfile?.name ?? params.nextSpeaker,
      currentTurnCount: String(params.totalTurns),
      knownCharacters: params.knownCharacters || "（无）",
      knownLocations: params.knownLocations || "（无）",
      iconicCuesBlock: formatIconicCuesBlockForPair(a.profile, b.profile),
      personaCardBlock: formatPersonaCardBlockForPair(a.profile, b.profile, {
        a: params.moodBelowMinor?.[a.profile.id],
        b: params.moodBelowMinor?.[b.profile.id],
      }),
      locationLine: formatLocationLine(params.locationCard),
    });

    return [{ role: "user", content }];
  }

  /**
   * WX-BRAIN-REQ-013 — 记忆隔离：按说话人分次生成台词。
   *
   * 只注入**当前说话人**检索出的记忆 + hearsay + 双方共享的对话历史（transcript），
   * 绝不注入对方的私有记忆检索结果（方案 §3 第一道墙）。
   * 对方仅以「名字/角色/ID」出现，模型不得替对方回忆其私事。
   */
  buildDialogueTurnMessagesForSpeaker(params: {
    speaker: { profile: CharacterProfile; state: CharacterState };
    other: { profile: CharacterProfile };
    speakerMemories: string;
    speakerHearsay?: string;
    motivation: string;
    location: string;
    gameTime: GameTime;
    sharedTranscript: { speaker: string; content: string }[];
    totalTurns: number;
    worldSocialContext?: string;
    worldDescription?: string;
    originalPrompt?: string;
    knownCharacters?: string;
    knownLocations?: string;
    locationCard?: LocationCard;
    /** WX-MOOD-REQ-002 — see buildDialogueTurnMessages's moodBelowMinor param. Omit → false. */
    moodBelowMinor?: Record<string, boolean>;
  }): Message[] {
    const { speaker, other, gameTime } = params;
    const timeString = tickToSceneTimeWithPeriod(gameTime.tick);
    const sceneEndingHint = getSceneEndingHint(gameTime.tick);

    const content = this.build("dialogue-turn-speaker", {
      speakerName: speaker.profile.name,
      speakerId: speaker.profile.id,
      speakerRole: speaker.profile.role,
      speakerStyle: speaker.profile.speakingStyle,
      speakerEmotion: getEmotionLabelSimple(
        speaker.state.emotionValence,
        speaker.state.emotionArousal,
      ),
      speakerMemories: params.speakerMemories || "（无）",
      speakerHearsay: params.speakerHearsay || "（无）",
      motivation: params.motivation,

      otherName: other.profile.name,
      otherId: other.profile.id,
      otherRole: other.profile.role,

      worldSocialContext: formatWorldSocialContext(params.worldSocialContext),
      worldviewCard: this.resolveWorldviewCard(params),
      location: params.location,
      day: String(gameTime.day),
      timeString,
      sceneEndingHint,
      transcript: formatTranscript(params.sharedTranscript),
      currentTurnCount: String(params.totalTurns),
      knownCharacters: params.knownCharacters || "（无）",
      knownLocations: params.knownLocations || "（无）",
      iconicCuesBlock: formatIconicCuesBlockForPair(speaker.profile, other.profile),
      personaCardBlock: formatPersonaCardBlockForPair(speaker.profile, other.profile, {
        a: params.moodBelowMinor?.[speaker.profile.id],
        b: params.moodBelowMinor?.[other.profile.id],
      }),
      locationLine: formatLocationLine(params.locationCard),
    });

    return [{ role: "user", content }];
  }

  buildDialogueFinalizeMessages(params: {
    participants: {
      profile: CharacterProfile;
      state: CharacterState;
      memoriesAboutOther: string;
    }[];
    location: string;
    initiatorId: string;
    initiatorMotivation: string;
    gameTime: GameTime;
    transcript: { speaker: string; content: string }[];
    endReason?: string;
    worldSocialContext?: string;
    worldDescription?: string;
    originalPrompt?: string;
  }): Message[] {
    const { participants, location, initiatorId, gameTime } = params;

    const a = participants.find((p) => p.profile.id === initiatorId)!;
    const b = participants.find((p) => p.profile.id !== initiatorId)!;
    const timeString = tickToSceneTimeWithPeriod(gameTime.tick);

    const content = this.build("dialogue-finalize", {
      nameA: a.profile.name,
      idA: a.profile.id,
      nameB: b.profile.name,
      idB: b.profile.id,
      worldSocialContext: formatWorldSocialContext(params.worldSocialContext),
      worldviewCard: this.resolveWorldviewCard(params),
      location,
      day: String(gameTime.day),
      timeString,
      motivation: params.initiatorMotivation,
      transcript: formatTranscript(params.transcript),
      endReason: params.endReason || "自然结束",
    });

    return [{ role: "user", content }];
  }

  buildDiaryMessages(params: {
    profile: CharacterProfile;
    todayMemories: string;
    gameDay: number;
    worldSocialContext?: string;
    worldDescription?: string;
    originalPrompt?: string;
  }): Message[] {
    const { profile, gameDay } = params;

    const content = this.build("diary", {
      name: profile.name,
      role: profile.role,
      speakingStyle: profile.speakingStyle,
      day: String(gameDay),
      todayMemories: params.todayMemories || "（今天没什么特别的事）",
      worldviewCard: this.resolveWorldviewCard(params),
      personaCardBlock: formatPersonaCardBlock(profile.personaCard),
    });

    return [{ role: "user", content }];
  }

  buildMemoryEvalMessages(params: {
    memories: { id: string; content: string }[];
  }): Message[] {
    const memoryList = params.memories
      .map((m) => `- [${m.id}] ${m.content}`)
      .join("\n");

    const content = this.build("memory-eval", {
      memoryList,
    });

    return [{ role: "user", content }];
  }

  buildSandboxChatMessages(params: {
    profile: CharacterProfile;
    state: CharacterState;
    memoriesBlock: string;
    userIdentity: string;
    transcript: { role: "user" | "character"; content: string }[];
    latestUserMessage: string;
  }): Message[] {
    const { profile, state } = params;

    const emotionLabel = getEmotionLabelSimple(
      state.emotionValence,
      state.emotionArousal,
    );

    const transcriptText =
      params.transcript.length === 0
        ? "（对话刚刚开始）"
        : params.transcript
            .map((t) => {
              const speaker = t.role === "user" ? "【对方】" : `【${profile.name}】`;
              return `${speaker} ${t.content}`;
            })
            .join("\n");

    const userIdentityBlock =
      params.userIdentity.trim().length > 0
        ? params.userIdentity.trim()
        : "对方没有给出具体身份——把 ta 当作一个忽然出现、你不太清楚底细的陌生对话者。";

    const content = this.build("sandbox-chat", {
      name: profile.name,
      role: profile.role,
      speakingStyle: profile.speakingStyle,
      coreMotivation: profile.coreMotivation,
      emotionLabel,
      memoriesBlock: params.memoriesBlock || "（没什么特别相关的记忆浮上来）",
      iconicCuesBlock: formatIconicCuesBlock(profile),
      userIdentityBlock,
      transcript: transcriptText,
      latestUserMessage: params.latestUserMessage,
    });

    return [{ role: "user", content }];
  }

  buildMicroReflectionMessages(params: {
    profile: CharacterProfile;
    gameDay: number;
    timeString?: string;
    currentFocus?: string;
    recentMemories: string;
  }): Message[] {
    const { profile, gameDay } = params;

    const content = this.build("micro-reflection", {
      name: profile.name,
      role: profile.role,
      day: String(gameDay),
      timeString: params.timeString || "此刻",
      currentFocus: params.currentFocus || "（此刻没有特别明确的牵挂）",
      recentMemories: params.recentMemories || "（这段时间没什么值得多想的）",
    });

    return [{ role: "user", content }];
  }

  buildReflectionMessages(params: {
    profile: CharacterProfile;
    gameDay: number;
    recentMemories: string;
    worldSocialContext?: string;
    worldDescription?: string;
    originalPrompt?: string;
  }): Message[] {
    const { profile, gameDay } = params;

    const content = this.build("reflection", {
      name: profile.name,
      role: profile.role,
      day: String(gameDay),
      recentMemories: params.recentMemories || "（今天没什么特别的事）",
      worldviewCard: this.resolveWorldviewCard(params),
    });

    return [{ role: "user", content }];
  }
}

function getEmotionLabelSimple(valence: number, arousal: number): string {
  if (arousal > 6) {
    if (valence > 1) return "兴奋";
    if (valence < -1) return "愤怒";
    return "紧张";
  }
  if (arousal > 3) {
    if (valence > 1) return "满足";
    if (valence < -1) return "沮丧";
    return "平静";
  }
  if (valence > 1) return "安宁";
  if (valence < -1) return "悲伤";
  return "无聊";
}

function formatPerception(p: Perception): string {
  const lines: string[] = [];
  const zoneSuffix = p.myZone ? `，你在${zoneLabel(p.myZone)}` : "";
  lines.push(`位置：${p.currentLocation}（${p.locationDescription}）${zoneSuffix}`);

  if (p.objectsHere.length > 0) {
    lines.push("可见物件：");
    for (const obj of p.objectsHere) {
      const interactions =
        obj.availableInteractions.length > 0
          ? `（可：${obj.availableInteractions.join("、")}）`
          : "";
      lines.push(
        `  - ${obj.name}（${obj.state}）${obj.stateDescription ? " " + obj.stateDescription : ""}${interactions}`,
      );
    }
  }

  if (p.charactersHere.length > 0) {
    lines.push("能看到的人：");
    for (const c of p.charactersHere) {
      const detailParts: string[] = [];
      if (c.zone) {
        detailParts.push(`在${zoneLabel(c.zone)}`);
      } else if (c.locationName && c.locationName !== p.currentLocation) {
        detailParts.push(`在${c.locationName}`);
      }
      if (c.currentAction) {
        detailParts.push(`正在${c.currentAction}`);
      }
      if (c.appearanceHint) {
        detailParts.push(c.appearanceHint);
      }
      if (c.emotionLabel) {
        detailParts.push(`看起来${c.emotionLabel}`);
      }
      lines.push(`  - ${c.name}${detailParts.length > 0 ? `（${detailParts.join("；")}）` : ""}`);
    }
  }

  if (p.recentEnvironmentChanges.length > 0) {
    lines.push("最近变化：" + p.recentEnvironmentChanges.join("；"));
  }

  if (p.recentActions && p.recentActions.length > 0) {
    lines.push("你最近做过的事：" + p.recentActions.join("→"));
  }

  return lines.join("\n");
}

function zoneLabel(zone: string): string {
  return zone === "中" ? "中央" : `${zone}侧`;
}

function formatTranscript(turns: { speaker: string; content: string }[]): string {
  if (turns.length === 0) return "（对话尚未开始）";
  return turns.map((turn) => `- ${turn.speaker}: ${turn.content}`).join("\n");
}

function formatWorldSocialContext(context?: string): string {
  const trimmed = typeof context === "string" ? context.trim() : "";
  if (trimmed) return trimmed;
  return "这是一个有自身日常秩序的小世界。让背景只作为处事底色，别机械复述设定。";
}

/**
 * WX-FLAVOR-REQ-001 — 世界观卡：世界描述文本 + 通用的「时代一致性」硬性约束。
 *
 * 来源优先级：worldSocialContext > worldDescription > originalPrompt。三者皆空/空白 →
 * 返回空字符串（整段省略，不注入任何标题/约束句）。约束句本身完全通用，不含任何世界
 * 专有名词，可套用到任意世界设定。
 */
export function buildWorldviewCard(params: {
  worldSocialContext?: string;
  worldDescription?: string;
  originalPrompt?: string;
}): string {
  const text =
    firstNonEmpty(params.worldSocialContext) ??
    firstNonEmpty(params.worldDescription) ??
    firstNonEmpty(params.originalPrompt);

  if (!text) return "";

  return [
    "## 世界观",
    text,
    "",
    "台词与内心活动必须符合这个世界的时代/科技/社会语感，不要出现与设定明显不符的元素（例如错误时代的称谓、食物、器物、机构）。",
  ].join("\n");
}

function firstNonEmpty(value?: string): string | undefined {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * WX-FLAVOR-REQ-002 — 人设卡补充小节：仅当 profile 携带 personaCard（来自 personas.json）
 * 时才输出「口头禅/关切/时代特质」小节；缺失时返回空字符串（不注入任何标题）。
 * speakingStyle 本身已在 config-loader 归一化阶段被 personaCard 覆盖，此处只渲染补充字段。
 */
function formatPersonaCardBlock(card?: PersonaCard): string {
  if (!card) return "";
  const lines: string[] = [];
  if (card.catchphrases && card.catchphrases.length > 0) {
    lines.push(`- 口头禅：${card.catchphrases.join(" / ")}`);
  }
  if (card.concerns && card.concerns.length > 0) {
    lines.push(`- 眼下关切：${card.concerns.join("；")}`);
  }
  if (card.cyberpunkTraits && card.cyberpunkTraits.trim()) {
    lines.push(`- 时代特质：${card.cyberpunkTraits.trim()}`);
  }
  if (lines.length === 0) return "";
  return ["## 人设补充", ...lines].join("\n");
}

/**
 * WX-FLAVOR-REQ-002 — 双人对话场景的人设补充小节：每方各自的 personaCard（若有）分别渲染，
 * 都没有则返回空字符串。
 *
 * WX-TRAIT-REQ-002 — 同一小节追加"性格提示"行：若该角色有 `traits`，取其 `traits[0]`
 * 对应的 `dialogueToneHint`（trait-library.ts）拼一行。没有 `traits`（`undefined`/空数组，
 * 向后兼容路径）则不追加，行为与改动前逐字节一致（不新增小节标题、不产生孤立文本）。
 *
 * WX-MOOD-REQ-002（spec/031 §4，轻度阈值）—— `moodBelowMinor` 由调用方（dialogue-generator.ts，
 * 已持有 IO 权限）算好后以布尔值传入（prompt-builder 本身零 IO，不直接读记忆库，保持既有纯度）；
 * 为 true 时追加"情绪提示：最近心情低落"一行。省略/false（既有调用点未传入该参数的行为）→
 * 不追加任何内容，逐字节不变（WX-MOOD-AC-002f）。
 */
function formatPersonaCardBlockForPair(
  a: CharacterProfile,
  b: CharacterProfile,
  moodBelowMinor?: { a?: boolean; b?: boolean },
): string {
  const blockA = [
    ...formatPersonaCardBodyLines(a.personaCard),
    ...formatTraitToneHintLines(a),
    ...formatLowMoodHintLines(moodBelowMinor?.a),
  ];
  const blockB = [
    ...formatPersonaCardBodyLines(b.personaCard),
    ...formatTraitToneHintLines(b),
    ...formatLowMoodHintLines(moodBelowMinor?.b),
  ];
  if (blockA.length === 0 && blockB.length === 0) return "";
  const sections: string[] = [];
  if (blockA.length > 0) sections.push(`### ${a.name}\n${blockA.join("\n")}`);
  if (blockB.length > 0) sections.push(`### ${b.name}\n${blockB.join("\n")}`);
  return ["## 人设补充", ...sections].join("\n\n");
}

/**
 * WX-TRAIT-REQ-002 — 从角色 traits[0] 取 dialogueToneHint 渲染成一行"性格提示"。
 * 无 traits 或 trait id 不在库中（理论上不会发生）→ 空数组，不产生任何输出行。
 */
function formatTraitToneHintLines(profile: CharacterProfile): string[] {
  const traitId = profile.traits?.[0];
  if (!traitId) return [];
  const trait = TRAIT_LIBRARY.find((t) => t.id === traitId);
  if (!trait) return [];
  return [`- 性格提示：${trait.dialogueToneHint}`];
}

/**
 * WX-MOOD-REQ-002（spec/031 §4，轻度阈值）—— mood < minor 时追加一行"情绪提示"。
 * `belowMinor` 为 falsy（`undefined`/`false`，向后兼容路径）→ 空数组，不产生任何输出行。
 */
function formatLowMoodHintLines(belowMinor: boolean | undefined): string[] {
  if (!belowMinor) return [];
  return ["- 情绪提示：最近心情低落"];
}

function formatPersonaCardBodyLines(card?: PersonaCard): string[] {
  if (!card) return [];
  const lines: string[] = [];
  if (card.catchphrases && card.catchphrases.length > 0) {
    lines.push(`- 口头禅：${card.catchphrases.join(" / ")}`);
  }
  if (card.concerns && card.concerns.length > 0) {
    lines.push(`- 眼下关切：${card.concerns.join("；")}`);
  }
  if (card.cyberpunkTraits && card.cyberpunkTraits.trim()) {
    lines.push(`- 时代特质：${card.cyberpunkTraits.trim()}`);
  }
  return lines;
}

/**
 * WX-FLAVOR-REQ-003 — 地点卡渲染成对话 prompt 的一行提示。`undefined`/`null` → 空字符串
 * （不注入任何行，也不留孤立占位符残留）。
 */
function formatLocationLine(card?: LocationCard | null): string {
  if (!card) return "";
  const ownerSuffix = card.owner ? `，由${card.owner}打理` : "";
  return `你现在在【${card.name}】——${card.purpose}${ownerSuffix}`;
}

function formatIconicCuesBlock(profile: CharacterProfile): string {
  return buildIconicCuesText(profile) || "（无）";
}

function formatIconicCuesBlockForPair(
  a: CharacterProfile,
  b: CharacterProfile,
): string {
  const textA = buildIconicCuesText(a);
  const textB = buildIconicCuesText(b);
  if (!textA && !textB) return "（无）";
  const sections: string[] = [];
  if (textA) sections.push(`### ${a.name}\n${textA}`);
  if (textB) sections.push(`### ${b.name}\n${textB}`);
  return sections.join("\n\n");
}

function buildIconicCuesText(profile: CharacterProfile): string {
  const lines: string[] = [];
  const cues = profile.iconicCues;
  const refs = profile.canonicalRefs;

  if (cues) {
    if (cues.speechQuirks && cues.speechQuirks.length > 0) {
      lines.push(`- 说话习惯：${cues.speechQuirks.join("；")}`);
    }
    if (cues.catchphrases && cues.catchphrases.length > 0) {
      lines.push(`- 口头禅（最多 2 个，不要每次都说）：${cues.catchphrases.join(" / ")}`);
    }
    if (cues.behavioralTics && cues.behavioralTics.length > 0) {
      lines.push(`- 小动作：${cues.behavioralTics.join("；")}`);
    }
  }

  if (refs) {
    if (refs.source) {
      lines.push(`- 原型来源：${refs.source}`);
    }
    if (refs.keyRelationships && refs.keyRelationships.length > 0) {
      lines.push(`- 过去真正在意的人：${refs.keyRelationships.join("；")}`);
    }
    if (refs.signatureMoments && refs.signatureMoments.length > 0) {
      lines.push(
        `- 标志性经历（藏起来的"软肋/执念"，别主动炫耀，只在情境触发时才轻轻流露）：${refs.signatureMoments.join("；")}`,
      );
    }
  }

  return lines.join("\n");
}

export const promptBuilder = new PromptBuilder();
