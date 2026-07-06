import type { LLMClient } from "../llm/llm-client.js";
import type { PromptBuilder, LocationCard } from "../llm/prompt-builder.js";
import {
  DialogueFinalizeSchema,
  DialogueTurnSchema,
} from "../llm/output-schemas.js";
import type { CharacterManager } from "../core/character-manager.js";
import type { WorldManager } from "../core/world-manager.js";
import type {
  DialogueResult,
  DialogueSession,
  DialogueTurnGeneration,
  GameTime,
} from "../types/index.js";
import type { MemoryEntry } from "../types/character.js";
import { relativeTimeLabel } from "../utils/time-helpers.js";
import { getWorldDir } from "../utils/config-loader.js";
import { getCharacterPosition } from "../store/character-state-store.js";

/** 只读取角色权威像素位置；查询失败（如极早期无表）一律回 null，绝不破坏对话流程。 */
function safeCharacterPosition(characterId: string): { x: number; y: number } | null {
  try {
    return getCharacterPosition(characterId);
  } catch {
    return null;
  }
}
import {
  formatHearsayContent,
  runDeterministicGossipExchange,
  computeGeneration,
  isDeterministicGossipEnabled,
  shouldForceWindDown,
} from "../agent-brain/memory/gossip.js";
import { pickTraitFallbackLine, pickLowMoodFallbackLine, thresholdModifierSumFor } from "../core/trait-library.js";
import { moodForCharacter, effectiveThresholds } from "../core/mood.js";

/**
 * WX-FLAVOR-REQ-003 — 地点系统接缝：可选 provider，由主控在真正接线地点系统时注入。
 * 不传 = 现状（不注入任何地点行）。故意不 import `core/locations.ts`（另一代理并行开发中），
 * 完全通过参数解耦，避免跨模块编译期依赖。
 *
 * 当前调用点暂无独立 x/y 坐标字段（`CharacterState` 只有 `location` 字符串），因此
 * `buildDialogueContext` 暂以 `0, 0` 占位调用；真实坐标接线由拿到地点系统真实签名的主控完成。
 */
export type LocationCardProvider = (
  mapId: string | null | undefined,
  x: number,
  y: number,
) => LocationCard | null;

export interface DialogueGeneratorDeps {
  locationCardProvider?: LocationCardProvider;
}

export class DialogueGenerator {
  constructor(
    private llmClient: LLMClient,
    private promptBuilder: PromptBuilder,
    private characterManager: CharacterManager,
    private worldManager: WorldManager,
    private deps?: DialogueGeneratorDeps,
  ) {}

  async generateNextTurn(params: {
    session: DialogueSession;
    gameTime: GameTime;
  }): Promise<DialogueTurnGeneration> {
    const { session, gameTime } = params;
    const context = this.buildDialogueContext(session, gameTime);

    try {
      // WX-BRAIN-REQ-013：记忆隔离开关（默认关，保持 baseline 逐字节不变）。
      // 开启时，只向当前说话人注入其自己检索出的记忆 + hearsay + 共享对话历史，
      // 绝不把对方的私有记忆检索结果塞进同一个 prompt（方案 §3 第一道墙）。
      const messages = isMemoryIsolationEnabled()
        ? this.buildIsolatedTurnMessages(session, gameTime, context)
        : this.promptBuilder.buildDialogueTurnMessages({
            participants: context.participants,
            location: context.locationName,
            initiatorId: session.initiatorId,
            initiatorMotivation: session.motivation,
            gameTime,
            transcript: session.transcript,
            nextSpeaker: session.nextSpeaker,
            totalTurns: session.totalTurns,
            hearsayA: context.hearsayA,
            hearsayB: context.hearsayB,
            worldSocialContext: this.worldManager.getWorldSocialContext(),
            worldDescription: this.worldManager.getWorldDescription(),
            originalPrompt: this.worldManager.getOriginalPrompt(),
            knownCharacters: this.formatKnownCharacters(),
            knownLocations: this.formatKnownLocations(),
            locationCard: context.locationCard ?? undefined,
            moodBelowMinor: context.moodBelowMinor,
          });

      const result = await this.llmClient.call({
        messages,
        schema: DialogueTurnSchema,
        options: { taskType: "dialogue_turn", characterId: session.nextSpeaker },
      });

      const llmOutput = result.data;
      const normalizedSpeaker = this.normalizeSpeaker(
        llmOutput.speaker,
        context.profileA,
        context.profileB,
        session.nextSpeaker,
      );
      const fallbackNextSpeaker =
        normalizedSpeaker === context.profileA.id
          ? context.profileB.id
          : context.profileA.id;

      const innerMonologue =
        typeof llmOutput.innerMonologue === "string" && llmOutput.innerMonologue.trim().length > 0
          ? llmOutput.innerMonologue.trim()
          : undefined;

      const tags = llmOutput.tags || [];

      // WX-TRAIT-REQ-002 — 离线/确定性占位台词（tags 含 "offline"，见
      // llm/offline-provider.ts#buildOfflineStructuredData 的 dialogue_turn 分支）目前对所有
      // 角色都是同一句固定模板。若说话人有 traits，改用其 traits[0] 对应的一小组固定兜底句
      // （trait-library.ts#traitFallbackLines）中按确定性哈希选出的一句，而不是通用模板。
      // 没有 traits 的角色（向后兼容路径，WX-TRAIT-AC-002b）不做任何替换，内容与改动前逐字节一致。
      //
      // WX-MOOD-REQ-002（spec/031 §4，轻度阈值）—— mood < minor 时优先套用"情绪低落"兜底句
      // （与 trait 语气分支并列独立、mood 优先——低落时的语气本就该盖过日常性格语气；mood 正常
      // 区间/无法算出 mood 时完全不受影响，回落到原有 trait/通用模板分支，逐字节不变）。
      const speakerContent = tags.includes("offline")
        ? this.applyMoodOrTraitFallbackLine(normalizedSpeaker, session, gameTime, llmOutput.content)
        : llmOutput.content;

      // WX-GOSSIP-REQ-004：近似复读检测——同一说话人最近 N=6 句里出现高度相似内容 → 强制收尾。
      // 离线/确定性占位台词（tags 含 offline/deterministic）本就模板化，白名单不误伤。
      const isRepeat = shouldForceWindDown(
        normalizedSpeaker,
        speakerContent,
        session.transcript,
        tags,
      );

      return {
        turn: {
          speaker: normalizedSpeaker,
          content: speakerContent,
          ...(innerMonologue ? { innerMonologue } : {}),
        },
        shouldContinue: isRepeat ? false : llmOutput.shouldContinue,
        suggestedNextSpeaker: this.normalizeSpeaker(
          llmOutput.suggestedNextSpeaker,
          context.profileA,
          context.profileB,
          fallbackNextSpeaker,
        ),
        endReason: isRepeat ? "话题重复，自然收束" : llmOutput.endReason,
        tags,
      };
    } catch {
      const fallbackSpeaker = session.nextSpeaker;
      return {
        turn: {
          speaker: fallbackSpeaker,
          content: "嗯，先聊到这里吧。",
        },
        shouldContinue: false,
        suggestedNextSpeaker: undefined,
        endReason: "模型调用失败，提前结束对话",
        tags: ["fallback"],
      };
    }
  }

  async finalizeDialogueSession(params: {
    session: DialogueSession;
    gameTime: GameTime;
  }): Promise<DialogueResult> {
    const { session, gameTime } = params;
    const context = this.buildDialogueContext(session, gameTime);

    try {
      const messages = this.promptBuilder.buildDialogueFinalizeMessages({
        participants: context.participants,
        location: context.locationName,
        initiatorId: session.initiatorId,
        initiatorMotivation: session.motivation,
        gameTime,
        transcript: session.transcript,
        endReason: session.endReason,
        worldSocialContext: this.worldManager.getWorldSocialContext(),
        worldDescription: this.worldManager.getWorldDescription(),
        originalPrompt: this.worldManager.getOriginalPrompt(),
      });

      const result = await this.llmClient.call({
        messages,
        schema: DialogueFinalizeSchema,
        options: {
          taskType: "dialogue_finalize",
          characterId: session.initiatorId,
        },
      });

      return await this.applyFinalization({
        session,
        gameTime,
        locationName: context.locationName,
        profileA: context.profileA,
        profileB: context.profileB,
        stateA: context.stateA,
        llmOutput: result.data,
      });
    } catch {
      return await this.applyFinalization({
        session,
        gameTime,
        locationName: context.locationName,
        profileA: context.profileA,
        profileB: context.profileB,
        stateA: context.stateA,
        llmOutput: {
          memoriesGenerated: {},
          tags: ["fallback"],
          endReason: session.endReason ?? "模型收尾失败，已强制结束",
        },
      });
    }
  }

  /**
   * WX-BRAIN-REQ-013 — 按说话人分次构造 turn prompt。
   * nextSpeaker 决定「当前说话人」；只注入其自己的记忆检索结果 + hearsay，
   * 对方仅以身份出现（对话历史 transcript 双方共享，合法）。
   */
  private buildIsolatedTurnMessages(
    session: DialogueSession,
    gameTime: GameTime,
    context: ReturnType<DialogueGenerator["buildDialogueContext"]>,
  ) {
    const speakerIsA = session.nextSpeaker === context.profileA.id;
    const speakerProfile = speakerIsA ? context.profileA : context.profileB;
    const speakerState = speakerIsA ? context.stateA : context.stateB;
    const otherProfile = speakerIsA ? context.profileB : context.profileA;
    // 只取当前说话人自己检索的记忆（memoriesAboutOther 已按说话人各自检索）。
    const speakerMemories = speakerIsA
      ? context.participants[0].memoriesAboutOther
      : context.participants[1].memoriesAboutOther;
    const speakerHearsay = speakerIsA ? context.hearsayA : context.hearsayB;

    return this.promptBuilder.buildDialogueTurnMessagesForSpeaker({
      speaker: { profile: speakerProfile, state: speakerState },
      other: { profile: otherProfile },
      speakerMemories,
      speakerHearsay,
      motivation: session.motivation,
      location: context.locationName,
      gameTime,
      sharedTranscript: session.transcript,
      totalTurns: session.totalTurns,
      worldSocialContext: this.worldManager.getWorldSocialContext(),
      worldDescription: this.worldManager.getWorldDescription(),
      originalPrompt: this.worldManager.getOriginalPrompt(),
      knownCharacters: this.formatKnownCharacters(),
      knownLocations: this.formatKnownLocations(),
      locationCard: context.locationCard ?? undefined,
      moodBelowMinor: context.moodBelowMinor,
    });
  }

  private buildDialogueContext(
    session: DialogueSession,
    gameTime: GameTime,
  ) {
    const [initiatorId, responderId] = session.participants;
    const profileA = this.characterManager.getProfile(initiatorId);
    const profileB = this.characterManager.getProfile(responderId);
    const stateA = this.characterManager.getState(initiatorId);
    const stateB = this.characterManager.getState(responderId);

    const memoriesA = this.characterManager.memoryManager.retrieveMemories({
      characterId: initiatorId,
      currentTime: gameTime,
      contextKeywords: [profileB.name, profileB.id],
      relatedCharacterIds: [responderId],
      topK: 5,
    });
    const memoriesB = this.characterManager.memoryManager.retrieveMemories({
      characterId: responderId,
      currentTime: gameTime,
      contextKeywords: [profileA.name, profileA.id],
      relatedCharacterIds: [initiatorId],
      topK: 5,
    });

    const fmtMem = (m: { gameDay: number; gameTick: number; content: string }) =>
      `- [${relativeTimeLabel(m.gameDay, m.gameTick, gameTime)}] ${m.content}`;
    const memoriesAtext =
      memoriesA.length > 0 ? memoriesA.map(fmtMem).join("\n") : "";
    const memoriesBtext =
      memoriesB.length > 0 ? memoriesB.map(fmtMem).join("\n") : "";

    const location = this.worldManager.getLocation(stateA.location);
    const locationName = location?.name ?? stateA.location;

    // WX-FLAVOR-REQ-003 × WX-LOC-REQ-002 — 地点卡钩子：有 provider 才调用，否则 locationCard
    // 恒为 null（不注入任何地点行，现状行为不变）。坐标取发起者的权威像素位置（character_states
    // 的 x/y，多图世界持久有值）；无位置记录 → 传 (0,0)，provider 半径匹配自然落空。
    const posA = safeCharacterPosition(initiatorId);
    const locationCard = this.deps?.locationCardProvider
      ? this.deps.locationCardProvider(stateA.mapId, posA?.x ?? 0, posA?.y ?? 0)
      : null;

    // WX-GOSSIP-REQ-003：hearsay 注入 prompt 前统一过一遍"听说/据说"前缀（幂等，已带前缀不重复）。
    const hearsayA = this.characterManager.memoryManager
      .getRecentHearsay(initiatorId, gameTime.day)
      .map((m) => `- ${formatHearsayContent(m.content)}`)
      .join("\n");
    const hearsayB = this.characterManager.memoryManager
      .getRecentHearsay(responderId, gameTime.day)
      .map((m) => `- ${formatHearsayContent(m.content)}`)
      .join("\n");

    // WX-MOOD-REQ-002（spec/031 §4，轻度阈值）—— 双方各自"mood 是否低于 minor 阈值"，供真实
    // LLM 路径的 prompt 组装（formatPersonaCardBlockForPair）追加"情绪提示"行。计算失败
    // （极早期无记忆表等）一律按 false 处理，绝不因此中断对话生成（同 applyMoodOrTraitFallbackLine
    // 的失败降级原则）。
    const moodBelowMinor: Record<string, boolean> = {
      [initiatorId]: this.isMoodBelowMinor(initiatorId, profileA.traits, gameTime),
      [responderId]: this.isMoodBelowMinor(responderId, profileB.traits, gameTime),
    };

    return {
      initiatorId,
      responderId,
      profileA,
      profileB,
      stateA,
      stateB,
      locationName,
      locationCard,
      hearsayA,
      hearsayB,
      moodBelowMinor,
      participants: [
        {
          profile: profileA,
          state: stateA,
          memoriesAboutOther: memoriesAtext,
        },
        {
          profile: profileB,
          state: stateB,
          memoriesAboutOther: memoriesBtext,
        },
      ],
    };
  }

  private async applyFinalization(params: {
    session: DialogueSession;
    gameTime: GameTime;
    locationName: string;
    profileA: { id: string; name: string };
    profileB: { id: string; name: string };
    stateA: { location: string };
    llmOutput: {
      memoriesGenerated: Record<string, string>;
      tags: string[];
      endReason?: string;
      hearsayGenerated?: Record<string, string>;
    };
  }): Promise<DialogueResult> {
    const { session, gameTime, locationName, profileA, profileB, stateA, llmOutput } =
      params;
    const [initiatorId, responderId] = session.participants;

    const memA =
      llmOutput.memoriesGenerated?.[initiatorId] ??
      llmOutput.memoriesGenerated?.[profileA.name] ??
      `和${profileB.name}聊了几句`;
    const memB =
      llmOutput.memoriesGenerated?.[responderId] ??
      llmOutput.memoriesGenerated?.[profileB.name] ??
      `和${profileA.name}聊了几句`;
    const tags = Array.from(
      new Set(["dialogue", ...session.tags, ...(llmOutput.tags || [])]),
    );

    this.characterManager.memoryManager.addMemory({
      characterId: initiatorId,
      type: "conversation",
      content: memA,
      gameTime,
      importance: 5,
      emotionalValence: 1,
      emotionalIntensity: 3,
      relatedCharacters: [responderId],
      relatedLocation: stateA.location,
      tags,
    });

    this.characterManager.memoryManager.addMemory({
      characterId: responderId,
      type: "conversation",
      content: memB,
      gameTime,
      importance: 5,
      emotionalValence: 1,
      emotionalIntensity: 3,
      relatedCharacters: [initiatorId],
      relatedLocation: stateA.location,
      tags,
    });

    const hasLlmHearsay =
      !!llmOutput.hearsayGenerated && Object.keys(llmOutput.hearsayGenerated).length > 0;

    if (hasLlmHearsay) {
      for (const [charId, hearsayContent] of Object.entries(llmOutput.hearsayGenerated!)) {
        const resolvedId =
          charId === profileA.id || charId === profileA.name
            ? initiatorId
            : charId === profileB.id || charId === profileB.name
              ? responderId
              : charId;
        // via = 对话对方（讲给 resolvedId 听的人）。
        const viaId = resolvedId === initiatorId ? responderId : initiatorId;

        // WX-GOSSIP-REQ-002：LLM 在线路径产生的 hearsay 同样打溯源标签。用 resolvedId 已持有的
        // 同内容记忆（若其本身是 hearsay）推导代际；找不到关联依据时兜底为一手转述（generation=1）。
        const existingViaMemory = this.findRelatedViaMemory(resolvedId, hearsayContent);
        const provenance = computeGeneration(existingViaMemory, viaId);
        const formattedContent = formatHearsayContent(hearsayContent);

        this.characterManager.memoryManager.addMemory({
          characterId: resolvedId,
          type: "hearsay",
          content: formattedContent,
          gameTime,
          importance: 5,
          emotionalValence: 0,
          emotionalIntensity: 2,
          relatedCharacters: [viaId],
          relatedLocation: stateA.location,
          tags: [...tags, "hearsay", `hearsay:gen${provenance.generation}`],
          sourceCharacterId: provenance.sourceCharacterId,
          viaCharacterId: provenance.viaCharacterId,
          generation: provenance.generation,
        });
      }
    } else if (isDeterministicGossipEnabled()) {
      // WX-GOSSIP-REQ-001：离线/快进档确定性八卦兜底——LLM 未产出 hearsayGenerated 时，
      // 双方各挑一条「自己 importance 最高、对方尚未持有」的记忆讲给对方听（seeded、确定性）。
      this.applyDeterministicGossipFallback({
        session,
        gameTime,
        locationName: stateA.location,
        initiatorId,
        responderId,
        tags,
      });
    }

    return {
      participants: [initiatorId, responderId],
      location: locationName,
      turns: session.transcript,
      memoriesGenerated: { [initiatorId]: memA, [responderId]: memB },
      tags,
      endReason: llmOutput.endReason ?? session.endReason,
    };
  }

  /**
   * WX-GOSSIP-REQ-002 — 为 LLM 产出的 hearsay 找一条"字符持有者已有的、内容相关的 hearsay"，
   * 用其代际推导新代际。找不到关联依据（持有者是亲历者本人，或无相关旧记忆）→ undefined，
   * 由 computeGeneration 兜底为一手转述（generation=1）。
   * 匹配口径：holderId 已有的 hearsay 记忆中，去除"听说/据说"前缀后的内容与新内容有词面重叠即视为相关。
   */
  private findRelatedViaMemory(
    holderId: string,
    newHearsayContent: string,
  ): MemoryEntry | undefined {
    const existing = this.characterManager.memoryManager
      .getRecentMemories(holderId, 1000)
      .filter((m) => m.type === "hearsay");
    const normalizedNew = newHearsayContent.trim().toLowerCase();
    return existing.find((m) => {
      const normalizedExisting = m.content.trim().toLowerCase();
      return (
        normalizedNew.length > 0 &&
        (normalizedExisting.includes(normalizedNew) ||
          normalizedNew.includes(normalizedExisting))
      );
    });
  }

  /**
   * WX-GOSSIP-REQ-001 — 确定性八卦兜底：双方各挑一条对方尚未持有的记忆讲给对方听，
   * 写入带溯源的 hearsay 记忆。纯粹委托给 gossip.ts 的纯函数选择逻辑，这里只做 IO（读双方
   * 全部记忆 + 写入结果）。找不到候选（某一方无可传播内容）时该方向静默跳过，不抛。
   */
  private applyDeterministicGossipFallback(params: {
    session: DialogueSession;
    gameTime: GameTime;
    locationName: string;
    initiatorId: string;
    responderId: string;
    tags: string[];
  }): void {
    const { session, gameTime, locationName, initiatorId, responderId, tags } = params;
    const memoryManager = this.characterManager.memoryManager;

    const aMemories = memoryManager.getRecentMemories(initiatorId, 1000);
    const bMemories = memoryManager.getRecentMemories(responderId, 1000);

    const worldSeed = getWorldDir() ?? "default-world";
    const exchange = runDeterministicGossipExchange({
      worldSeed,
      gameDay: gameTime.day,
      a: { id: initiatorId, memories: aMemories },
      b: { id: responderId, memories: bMemories },
    });

    // WX-GOSSIP-REQ-005：源记忆自身的 tags（如 god/whisper 注入时打的传播用 tag）必须透传到
    // 新写入的 hearsay 记忆，否则 /api/diffusion/:tag 的按 tag 精确匹配检索在第一跳就会断链。
    if (exchange.toA) {
      memoryManager.addMemory({
        characterId: initiatorId,
        type: "hearsay",
        content: exchange.toA.content,
        gameTime,
        importance: 5,
        emotionalValence: 0,
        emotionalIntensity: 2,
        relatedCharacters: [exchange.toA.viaCharacterId],
        relatedLocation: locationName,
        tags: Array.from(
          new Set([
            ...tags,
            ...exchange.toA.sourceTags,
            "hearsay",
            "gossip_fallback",
            `hearsay:gen${exchange.toA.generation}`,
          ]),
        ),
        sourceCharacterId: exchange.toA.sourceCharacterId,
        viaCharacterId: exchange.toA.viaCharacterId,
        generation: exchange.toA.generation,
      });
    }

    if (exchange.toB) {
      memoryManager.addMemory({
        characterId: responderId,
        type: "hearsay",
        content: exchange.toB.content,
        gameTime,
        importance: 5,
        emotionalValence: 0,
        emotionalIntensity: 2,
        relatedCharacters: [exchange.toB.viaCharacterId],
        relatedLocation: locationName,
        tags: Array.from(
          new Set([
            ...tags,
            ...exchange.toB.sourceTags,
            "hearsay",
            "gossip_fallback",
            `hearsay:gen${exchange.toB.generation}`,
          ]),
        ),
        sourceCharacterId: exchange.toB.sourceCharacterId,
        viaCharacterId: exchange.toB.viaCharacterId,
        generation: exchange.toB.generation,
      });
    }

    // session 目前未被读取（保留形参以便未来按会话上下文扩展选择策略，如排除刚讨论过的话题）。
    void session;
  }

  /**
   * WX-TRAIT-REQ-002 — 离线兜底台词的 trait 分支：说话人有 `traits` 时，用
   * `pickTraitFallbackLine` 从其 `traits[0]` 对应的固定句池中确定性选一句替换掉通用占位句；
   * 没有 `traits`（`undefined` 或空数组，向后兼容路径）或该 trait 无对应句池
   * （理论上不会发生，因为 `traitsFor` 恒产合法 id）时，原样返回 `fallbackContent`
   * （即 offline-provider.ts 的通用占位句，行为与改动前逐字节一致）。
   *
   * 种子取 `session.id + session.totalTurns`：同一会话同一轮次两次调用产同一句
   * （WX-TRAIT-AC-002c），不同轮次/不同会话大概率选到不同句子。
   */
  /**
   * WX-MOOD-REQ-002（spec/031 §4，轻度阈值）—— 判定某角色当前 mood 是否低于其 minor 阈值，
   * 供真实 LLM 路径的 prompt 组装用。计算失败一律返回 false（按"mood 正常"处理，不中断流程）。
   */
  private isMoodBelowMinor(
    characterId: string,
    traits: string[] | undefined,
    gameTime: GameTime,
  ): boolean {
    try {
      const thresholds = effectiveThresholds(thresholdModifierSumFor(traits));
      return moodForCharacter(characterId, gameTime) < thresholds.minor;
    } catch {
      return false;
    }
  }

  private applyTraitFallbackLine(
    speakerId: string,
    session: DialogueSession,
    fallbackContent: string,
  ): string {
    let traits: string[] | undefined;
    try {
      traits = this.characterManager.getProfile(speakerId)?.traits;
    } catch {
      traits = undefined;
    }
    const callSeed = `${session.id}|${session.totalTurns}`;
    const picked = pickTraitFallbackLine(speakerId, traits, callSeed);
    return picked ?? fallbackContent;
  }

  /**
   * WX-MOOD-REQ-002（spec/031 §4，轻度阈值）—— 在既有 `applyTraitFallbackLine` 之前先判定
   * mood：说话人 mood < effectiveThresholds(...).minor 时，改用"情绪低落"兜底句
   * （`pickLowMoodFallbackLine`，与 trait 句池并列独立，见 trait-library.ts 注释）；否则原样
   * 委托给已验证过的 `applyTraitFallbackLine`（trait 分支/通用模板兜底，行为不变）。
   * 算不出 mood（如极早期无记忆表/查询异常）一律按"mood 正常"处理，退回 trait 分支
   * （WX-MOOD-AC-002f 向后兼容——不应该因为 mood 计算失败而破坏已验证的 trait 兜底路径）。
   */
  private applyMoodOrTraitFallbackLine(
    speakerId: string,
    session: DialogueSession,
    gameTime: GameTime,
    fallbackContent: string,
  ): string {
    try {
      const traits = this.characterManager.getProfile(speakerId)?.traits;
      const thresholdSum = thresholdModifierSumFor(traits);
      const thresholds = effectiveThresholds(thresholdSum);
      const mood = moodForCharacter(speakerId, gameTime);
      if (mood < thresholds.minor) {
        const callSeed = `${session.id}|${session.totalTurns}`;
        return pickLowMoodFallbackLine(speakerId, callSeed);
      }
    } catch {
      // mood 计算失败 → 按"mood 正常"处理，退回既有 trait 分支（不让 mood 故障影响既有行为）。
    }
    return this.applyTraitFallbackLine(speakerId, session, fallbackContent);
  }

  private normalizeSpeaker(
    rawSpeaker: string | undefined,
    profileA: { id: string; name: string },
    profileB: { id: string; name: string },
    fallback: string,
  ): string {
    if (!rawSpeaker) return fallback;
    const normalized = rawSpeaker.trim();
    const nameToId: Record<string, string> = {
      [profileA.name]: profileA.id,
      [profileB.name]: profileB.id,
      [profileA.id]: profileA.id,
      [profileB.id]: profileB.id,
    };
    return nameToId[normalized] ?? fallback;
  }

  private formatKnownCharacters(): string {
    return this.characterManager
      .getAllProfiles()
      .map((p) => {
        const nickname =
          p.nickname && p.nickname !== p.name ? `，又称${p.nickname}` : "";
        return `- ${p.name}（${p.id} / ${p.role}${nickname}）`;
      })
      .join("\n");
  }

  private formatKnownLocations(): string {
    return this.worldManager
      .getAllLocations()
      .map((loc) => `- ${loc.name}（${loc.id}）`)
      .join("\n");
  }
}

/**
 * WX-BRAIN-REQ-013 记忆隔离开关。默认关（保持 Phase 0–14 baseline 逐字节不变）。
 * `WX_MEMORY_ISOLATION=1` 时启用「按说话人分次」的 turn prompt 路径。
 */
export function isMemoryIsolationEnabled(): boolean {
  return process.env.WX_MEMORY_ISOLATION === "1";
}
