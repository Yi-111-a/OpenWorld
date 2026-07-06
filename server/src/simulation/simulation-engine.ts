import type {
  ActionDecision,
  DialogueEventData,
  DialogueResult,
  DialogueSession,
  DialogueTurn,
  Perception,
  SimulationEvent,
  GameTime,
} from "../types/index.js";
import type { WorldManager } from "../core/world-manager.js";
import type { CharacterManager } from "../core/character-manager.js";
import type { LLMClient } from "../llm/llm-client.js";
import type { PromptBuilder } from "../llm/prompt-builder.js";
import { DecisionMaker } from "./decision-maker.js";
import { DialogueGenerator } from "./dialogue-generator.js";
import { buildPerception } from "./perceiver.js";
import { buildActionMenu } from "./action-menu-builder.js";
import { executeAction, completeAction } from "./action-executor.js";
import {
  DiarySchema,
  MemoryEvalSchema,
  MicroReflectionSchema,
  ReflectionSchema,
} from "../llm/output-schemas.js";
import * as memoryStore from "../store/memory-store.js";
import { listControlledCharacterIds } from "../store/character-state-store.js";
import { stepAiNeeds } from "../services/needs-ai.js";
import { stepAiCombat } from "../services/combat-ai.js";
import { stepAiBrain, isBrainEnabled } from "../agent-brain/index.js";
import { stepVendorRestock } from "../services/vendor-restock.js";
import { seedQuests } from "../services/quest-seed.js";
import { expireStaleOfferedQuests } from "../store/quest-store.js";
import { QUEST_OFFER_EXPIRE_AFTER_DAYS } from "../core/quests.js";
import { maybeDirect } from "./director.js";
import { maybeTriggerMentalBreak } from "./mental-break.js";
import { moodForCharacter, effectiveThresholds } from "../core/mood.js";
import { thresholdModifierSumFor } from "../core/trait-library.js";
import { hashString } from "./director-seeds.js";
import {
  buildDecideDeps,
  buildConversationTurnGenerator,
  buildReflectionClient,
  buildDailyPlanClient,
} from "./brain-online-deps.js";
import {
  absoluteTick,
  getBatchTicksForOneCycle,
  tickToSceneTimeWithPeriod,
} from "../utils/time-helpers.js";
import { generateId } from "../utils/id-generator.js";
import * as eventStore from "../store/event-store.js";
import { calculateDramScore, flagHighDramaEvents } from "../content/drama-scorer.js";
import { extractQuotes } from "../content/quote-extractor.js";
import { generateDailySummary } from "../content/summary-generator.js";

/**
 * mulberry32 — small deterministic PRNG (same family/implementation as
 * agent-brain/decision/fallback.ts's mulberry32; duplicated locally rather than imported
 * to keep simulation/ and agent-brain/decision/ independent — both are tiny, stable, and
 * this module has no other reason to depend on the decision subsystem). Given the same
 * 32-bit seed it yields the same [0,1) sequence on every platform.
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic Fisher-Yates shuffle, seeded by `seed` (a 32-bit int). Same seed → same
 * output order, on every run/platform (WX bug fix: this previously called Math.random(),
 * which broke cross-run determinism for test/experiment-bar-night.test.ts — two runs with
 * the identical seed/world produced different per-tick character processing order, which
 * cascaded into different conversation pairings/timings each run).
 */
function shuffle<T>(arr: T[], seed: number): T[] {
  const rand = mulberry32(seed);
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const MAX_DIALOGUE_TURNS_PER_TICK = 2;
const WORLD_ACTION_TARGET_PREFIX = "world_action:";

type TickIntent = {
  decision: ActionDecision;
};

export class SimulationEngine {
  private decisionMaker: DecisionMaker;
  private dialogueGenerator: DialogueGenerator;
  private memoryEvalQueue: Promise<void> = Promise.resolve();
  // 本 tick 被玩家接管的角色集合（WX-MOVE-REQ-003）：AI 不替它决策/移动/拉入对话。
  private controlledIds: Set<string> = new Set();

  constructor(
    private worldManager: WorldManager,
    private characterManager: CharacterManager,
    private llmClient: LLMClient,
    private promptBuilder: PromptBuilder,
  ) {
    this.decisionMaker = new DecisionMaker(
      llmClient,
      promptBuilder,
      characterManager,
      worldManager,
    );
    this.dialogueGenerator = new DialogueGenerator(
      llmClient,
      promptBuilder,
      characterManager,
      worldManager,
    );
  }

  async simulateTick(): Promise<SimulationEvent[]> {
    const events: SimulationEvent[] = [];
    const tickAdvance = this.worldManager.advanceTick();
    const { previousTime, currentTime: gameTime, didAdvanceDay } = tickAdvance;
    const absNow = absoluteTick(gameTime);

    if (didAdvanceDay) {
      // Phase 15（WX-ECON-REQ-009）：跨游戏日 → 商贩按已售存量回补（无售出恒零动作 → 基线不跨日无影响）。
      try { stepVendorRestock(gameTime); } catch (err) { console.error("[SimEngine] Vendor restock error:", err); }
      // WX-QUEST-REQ-010 — 跨游戏日 → 重新扫描全体 NPC 记忆派生任务（幂等 INSERT OR IGNORE，
      // 不会重复/复活任务；此前只在世界加载时播种一次，导致"导演"等系统在活跑期间新写入的
      // 合格记忆永远不会被翻出来生成任务）+ 清扫长期无人问津的过期 offer（不影响任何已
      // accepted/completed 的进度）。两者均为确定性纯规则 + 幂等落库，无 LLM、无随机。
      try {
        seedQuests({
          npcs: this.characterManager.getAllProfiles().map((p) => ({ id: p.id, name: p.name })),
          getMemories: (id) => memoryStore.getMemoriesByCharacter(id),
          gameTime,
          resolveName: (id) => {
            try {
              return this.characterManager.getProfile(id).name;
            } catch {
              return undefined;
            }
          },
        });
        expireStaleOfferedQuests(gameTime.day, QUEST_OFFER_EXPIRE_AFTER_DAYS);
      } catch (err) {
        console.error("[SimEngine] Quest lifecycle step error:", err);
      }

      // WX-MOOD-REQ-002（spec/031 §4，重度阈值）—— 新一天开始时，逐角色检查 mood 是否跌破
      // extreme 阈值，触发一次性"精神崩溃"。门控同导演系统（默认关时 isBrainEnabled() 为
      // false，整个循环不执行、不读取任何状态——基线逐字节不变）。
      //
      // 放置位置的判断依据（与本任务原计划"main 体 gameTime.tick===0"不同，记录改动理由）：
      // `advanceTick()` 的实现决定了 `newTick===0` 与 `newDay!==day`（即 `didAdvanceDay`）
      // 恒同时成立——跨日的那一 tick 必然同时是 tick 0 且 `didAdvanceDay===true`，而
      // `didAdvanceDay===true` 分支在上面已经 `return` 了。也就是说 main 体里"gameTime.tick===0"
      // 这个条件在当前引擎实现下不可达（下面的导演系统同款判断——spec/023 一样从未在真实
      // simulateTick 循环里被触发过，只在 director-trigger.test.ts 里直接单测 maybeDirect() 本身）。
      // 因此把"新一天开始时执行一次"这个真正意图放在这里——与同一分支内的 stepVendorRestock /
      // seedQuests（本来就是"跨游戏日→做一次"的既有真实接线范式）对齐，而不是照抄一个不可达
      // 的旧条件。每个角色独立 try/catch（镜像 tickPassiveUpdate 循环的按角色隔离失败方式）：
      // 一个角色的 mood 计算/触发失败不影响其余角色。
      //
      // 注意：不把 result.event push 进本 tick 的 `events` 批——`maybeTriggerMentalBreak`
      // 内部已自行 `eventStore.appendEvent(event)`（mirrors director.ts 的"直接调用同一批
      // 落库原语"模式），若再 push 进 `events` 会被下面的 `finalizeTickEvents`→
      // `eventStore.appendEvents(events)` 二次写入，触发事件 id 主键冲突（同一 id 落库两次）。
      if (isBrainEnabled()) {
        for (const profile of this.characterManager.getAllProfiles()) {
          try {
            const mood = moodForCharacter(profile.id, gameTime);
            // thresholdModifierSum 现已接线到该角色的真实 traits（thresholdModifierSumFor，
            // 镜像 agent-brain/step.ts、agent-brain/planning-step.ts、dialogue-generator.ts
            // 同一处的接线）；无 traits 的角色求和恒为 0，行为与改动前逐字节一致。
            const thresholds = effectiveThresholds(thresholdModifierSumFor(profile.traits));
            const location = this.characterManager.getState(profile.id).location;
            maybeTriggerMentalBreak({
              worldManager: this.worldManager,
              characterManager: this.characterManager,
              characterId: profile.id,
              mood,
              extremeThreshold: thresholds.extreme,
              gameTime,
              location,
            });
          } catch (err) {
            console.error(`[SimEngine] Mental-break check error for ${profile.id}:`, err);
          }
        }
      }

      // WX-DIR-REQ-001/002（spec/023）— 导演系统：新一天开始时尝试一次 drama 低迷检测 + 种子
      // 事件注入。门控关（默认）时 isBrainEnabled() 为 false，整个块不执行、不读取任何状态——
      // 基线逐字节不变。try/catch 包裹：导演失败绝不破坏 tick（镜像 stepAiBrain 的 house style）。
      //
      // 放置位置的修正（与本模块原计划"main 体 gameTime.tick===0"不同，记录改动理由，同
      // WX-MOOD-REQ-002 的既有记录）：`advanceTick()` 保证 `newTick===0` 与 `didAdvanceDay===true`
      // 恒同时成立，而 `didAdvanceDay===true` 分支本就在此 return——main 体里的
      // "gameTime.tick===0" 判断在当前引擎实现下不可达（此前只在 director-trigger.test.ts 里
      // 直接单测 maybeDirect() 本身，从未在真实 simulateTick 循环中触发过）。因此把"新一天开始时
      // 执行一次"这个真正意图移到这里——与同一分支内的 stepVendorRestock / seedQuests / mood
      // 检查（本来就是"跨游戏日→做一次"的既有真实接线范式）对齐。
      //
      // 注意：不把 directorResult.event push 进本 tick 的 `events` 批——`maybeDirect` 内部已自行
      // `eventStore.appendEvent(event)`（spec/023 §1.2），若再 push 进 `events` 会被下面的
      // `finalizeTickEvents`→`eventStore.appendEvents(events)` 二次写入，触发事件 id 主键冲突
      // （同一 id 落库两次——镜像上面 mood 段落同一注意事项）。
      if (isBrainEnabled()) {
        try {
          await maybeDirect({
            worldManager: this.worldManager,
            characterManager: this.characterManager,
            gameTime,
          });
        } catch (err) {
          console.error("[SimEngine] Director step error:", err);
        }
      }

      events.push(...await this.runCycleTransition(previousTime));
      return this.finalizeTickEvents(events);
    }

    // 被控角色排除出 AI 决策（WX-MOVE-REQ-003）：每 tick 读一次权威被控集合。
    this.controlledIds = new Set(listControlledCharacterIds());

    // 确定性 shuffle 种子（bug fix）：镜像 director.ts 的 "worldName|purpose|<time key>" 派生
    // 约定（见 director.ts 的 `hashString(`${worldName}|director|${gameTime.day}`)`），但这里
    // 用 absNow（绝对 tick）而非 day 作为时间键——shuffle 意在"打散每 tick 的角色处理顺序以避免
    // 系统性偏向"，必须逐 tick 变化，而 director 的选种只需逐日变化一次。同一
    // (worldName, absNow) → 同一 shuffle 顺序（跨进程/跨平台可复现），且随 tick 推进自然变化
    // （保留原本"避免总是先处理同一批角色"的设计意图，只是把来源从 Math.random() 换成确定性
    // 种子 PRNG）。
    const worldName = this.worldManager.getWorldName();
    const shuffleSeed = hashString(`${worldName}|tick_shuffle|${absNow}`);
    const allChars = shuffle(this.characterManager.getAllProfiles(), shuffleSeed);

    for (const char of allChars) {
      events.push(
        ...this.characterManager.tickPassiveUpdate(char.id, gameTime),
      );
    }

    // Phase 9（WX-AUTO-REQ-003）：需求驱动的**确定性**自主步——饿/累且非被控的 NPC 自主用/买食物恢复。
    // stepAiNeeds 在自己的单事务内落库并追加 autonomy 事件（不并入本 tick 的批，避免二次 append）。
    // 满值（stamina≥40 且 hp≥50）时 decideNeedsAction 恒 none → 满值基线零动作、逐字节不变（守 WX-AUTO-AC-003）。
    try {
      stepAiNeeds(allChars.map((c) => c.id), {
        characterManager: this.characterManager,
        worldManager: this.worldManager,
      });
    } catch (err) {
      console.error("[SimEngine] Autonomous needs step error:", err);
    }

    // Phase 10（WX-COMBAT-REQ-003）：确定性自主反击——近期被攻击的非被控 NPC 反击攻击者。
    // 无 combat_attack 事件（满值/和平基线）→ 恒不动作 → 基线逐字节不变。
    try {
      stepAiCombat(allChars.map((c) => c.id), {
        characterManager: this.characterManager,
        worldManager: this.worldManager,
      });
    } catch (err) {
      console.error("[SimEngine] Autonomous combat step error:", err);
    }

    // Phase 14（WX-BRAIN-REQ-005）：自由智能体大脑步——**门控默认关**（WX_AGENT_BRAIN!=="1"）时
    // stepAiBrain 早返回零动作 → 基线逐字节不变、既有测试不破。开启时非被控 NPC 自由游走 / 自主对话
    // 走大脑；needs/combat/quest 仍走各自既有确定性 step（并存）。大脑只出意图，状态变化经桥接→既有
    // 命令/服务→单事务→事件（WX-SEC-REQ-001）。自身单事务落库、追加带 "brain" 标签的既有事件
    // （不并入本 tick 批，避免二次 append）。try/catch 包裹：大脑失败绝不破坏 tick。
    // WX-PLAN-AC-005.5：门控开时，本 tick 处于「免费 plan-follow」的 NPC（唤醒门判定不慎思）
    // 也跳过引擎自身的 per-tick reactive_decision（DecisionMaker）——唤醒制覆盖两条慎思通道。
    // 门控关：stepAiBrain 早返回 throttled=[] → 过滤为空集 → 引擎行为与现在完全一致（硬红线）。
    let brainThrottled = new Set<string>();
    try {
      // 收口接线：给大脑真正接上在线 LLM（此前 decideDeps/conversationTurnGenerator/
      // reflectionClient/dailyPlanClient 均未传入，导致大脑决策与对话永远走离线确定性
      // 兜底——即使服务端本身在线跑，也只有"上游 DecisionMaker/DialogueGenerator"这
      // 一条并行系统真正调用了 LLM。四个 build* 工厂各自复用同一份 isOfflineLLM 判定：
      // 离线（WX_OFFLINE=1 或无 key）时全部返回 undefined，与改动前的行为逐字节一致；
      // 只有在线时才真正接线，且每个适配器失败仍按各自调用方既有的离线占位兜底降级。
      const brainResult = await stepAiBrain(allChars.map((c) => c.id), {
        characterManager: this.characterManager,
        worldManager: this.worldManager,
        dialogueGenerator: this.dialogueGenerator,
        decideDeps: buildDecideDeps(this.llmClient),
        conversationTurnGenerator: buildConversationTurnGenerator(this.llmClient),
        reflectionClient: buildReflectionClient(this.llmClient),
        dailyPlanClient: buildDailyPlanClient(this.llmClient),
      });
      if (brainResult.enabled) {
        brainThrottled = new Set(brainResult.throttled);
      }
    } catch (err) {
      console.error("[SimEngine] Autonomous brain step error:", err);
    }

    const activeSessions = this.reconcileDialogueSessions();
    const decisionEligible: string[] = [];

    for (const char of allChars) {
      // 被控角色：AI 不替它决策/移动，其权威 location/position 不被 tick 改动。
      if (this.controlledIds.has(char.id)) continue;
      try {
        // prepareCharacterForTick 必须照常运行（完成到期动作）；唤醒过滤只影响是否进入决策波。
        const shouldDecide = this.prepareCharacterForTick(
          char.id,
          gameTime,
          absNow,
          events,
        );
        if (shouldDecide && !brainThrottled.has(char.id)) {
          decisionEligible.push(char.id);
        }
      } catch (err) {
        console.error(`[SimEngine] Error preparing ${char.id}:`, err);
      }
    }

    const intents = await this.buildTickIntents(decisionEligible, gameTime, events);
    const dialogueIntentByInitiator = new Map<string, ActionDecision>();

    for (const charId of decisionEligible) {
      const intent = intents.get(charId);
      if (intent?.decision.actionType === "talk_to") {
        const movementDecision = this.buildMoveTowardDialogueTargetDecision(
          charId,
          intent.decision,
        );
        if (movementDecision) {
          intent.decision = movementDecision;
        } else {
          dialogueIntentByInitiator.set(charId, intent.decision);
        }
      }
    }

    const selectedSessions = this.selectDialogueSessions({
      allChars,
      gameTime,
      activeSessions,
      dialogueIntentByInitiator,
      absNow,
    });
    const charsReservedForDialogue = new Set(
      selectedSessions.flatMap((session) => session.participants),
    );

    for (const charId of decisionEligible) {
      if (charsReservedForDialogue.has(charId)) continue;

      const intent = intents.get(charId);
      if (!intent || intent.decision.actionType === "talk_to") continue;

      events.push(
        ...executeAction(
          intent.decision,
          charId,
          this.worldManager,
          this.characterManager,
          gameTime,
        ),
      );
    }

    const sessionResults = await Promise.allSettled(
      selectedSessions.map((session) =>
        this.runDialogueSession(session, gameTime, absNow),
      ),
    );

    for (const result of sessionResults) {
      if (result.status === "fulfilled") {
        events.push(...result.value);
      } else {
        console.error("[SimEngine] Dialogue session error:", result.reason);
      }
    }

    if (this.shouldRunMicroReflectionWave(gameTime)) {
      events.push(...await this.runMicroReflectionWave(gameTime));
    }

    this.scheduleRecentMemoryEvaluation(gameTime);
    return this.finalizeTickEvents(events);
  }

  async simulateDay(): Promise<SimulationEvent[]> {
    const allEvents: SimulationEvent[] = [];
    const currentTime = this.worldManager.getCurrentTime();
    const sceneConfig = this.worldManager.getSceneConfig();
    const maxTicks = getBatchTicksForOneCycle({
      sceneType: sceneConfig.sceneType,
      startTime: sceneConfig.startTime,
      tickDurationMinutes: sceneConfig.tickDurationMinutes,
      maxTicks: sceneConfig.maxTicks,
      sceneDay: currentTime.day,
      displayFormat: sceneConfig.displayFormat,
      multiDay: sceneConfig.multiDay,
    });
    for (let i = 0; i < maxTicks; i++) {
      const events = await this.simulateTick();
      allEvents.push(...events);
      const gt = this.worldManager.getCurrentTime();
      process.stdout.write(
        `\r  Day ${gt.day} Tick ${gt.tick}/${maxTicks - 1} (events: ${allEvents.length})`,
      );
    }
    console.log();
    return allEvents;
  }

  async simulateDays(count: number): Promise<void> {
    for (let d = 0; d < count; d++) {
      const gt = this.worldManager.getCurrentTime();
      console.log(`\n--- Simulating Day ${gt.day} ---`);
      await this.simulateDay();
    }
  }

  private finalizeTickEvents(events: SimulationEvent[]): SimulationEvent[] {
    for (const event of events) {
      event.dramScore = calculateDramScore(event, this.characterManager);
    }
    flagHighDramaEvents(events);
    for (const event of events.filter((e) => e.type === "dialogue")) {
      extractQuotes(event, this.characterManager);
    }
    if (events.length > 0) {
      eventStore.appendEvents(events);
    }
    return events;
  }

  private async runCycleTransition(
    cycleEndTime: GameTime,
  ): Promise<SimulationEvent[]> {
    const events: SimulationEvent[] = [];

    const absNow = absoluteTick(cycleEndTime);
    events.push(...await this.closeAllActiveDialogues(cycleEndTime, absNow));
    await this.flushPendingMemoryEvaluation();

    const reflectionEvents = await this.runReflection(cycleEndTime);
    events.push(...reflectionEvents);

    this.runEndOfDayDecay(cycleEndTime);

    this.worldManager.createSnapshot(`Day ${cycleEndTime.day} ended`);
    this.worldManager.resetTransientStateForNewScene();
    this.characterManager.resetStatesForNewScene();
    this.scheduleDailySummary(cycleEndTime.day);
    return events;
  }

  private async flushPendingMemoryEvaluation(): Promise<void> {
    try {
      await this.memoryEvalQueue;
    } catch (err) {
      console.error("[SimEngine] Pending memory evaluation flush error:", err);
    }
  }

  private scheduleDailySummary(day: number): void {
    void generateDailySummary(day, this.llmClient).catch((err) => {
      console.error("[SimEngine] Daily summary error:", err);
    });
  }

  private shouldRunMicroReflectionWave(gameTime: GameTime): boolean {
    const ticksPerHour = Math.max(
      1,
      Math.round(60 / this.worldManager.getSceneConfig().tickDurationMinutes),
    );
    return gameTime.tick > 0 && gameTime.tick % ticksPerHour === 0;
  }

  private async runMicroReflectionWave(
    gameTime: GameTime,
  ): Promise<SimulationEvent[]> {
    const events: SimulationEvent[] = [];
    const ticksPerHour = Math.max(
      1,
      Math.round(60 / this.worldManager.getSceneConfig().tickDurationMinutes),
    );

    for (const profile of this.characterManager.getAllProfiles()) {
      try {
        const recentMemories = this.characterManager.memoryManager
          .getMemoriesByDay(profile.id, gameTime.day)
          .filter((memory) => {
            if (memory.type === "reflection") return false;
            const age = absoluteTick(gameTime) - absoluteTick({
              day: memory.gameDay,
              tick: memory.gameTick,
            });
            return age >= 0 && age <= ticksPerHour;
          });

        if (recentMemories.length < 2) continue;

        const messages = this.promptBuilder.buildMicroReflectionMessages({
          profile,
          gameDay: gameTime.day,
          timeString: tickToSceneTimeWithPeriod(
            gameTime.tick,
            {
              sceneType: this.worldManager.getSceneConfig().sceneType,
              startTime: this.worldManager.getSceneConfig().startTime,
              tickDurationMinutes: this.worldManager.getSceneConfig().tickDurationMinutes,
              maxTicks: this.worldManager.getSceneConfig().maxTicks,
              sceneDay: gameTime.day,
              displayFormat: this.worldManager.getSceneConfig().displayFormat,
              multiDay: this.worldManager.getSceneConfig().multiDay,
            },
          ),
          currentFocus:
            this.worldManager.getGlobal(`current_focus:${profile.id}`) ?? undefined,
          recentMemories: recentMemories.map((m) => `- ${m.content}`).join("\n"),
        });

        const result = await this.llmClient.call({
          messages,
          schema: MicroReflectionSchema,
          options: { taskType: "micro_reflection", characterId: profile.id },
        });

        this.characterManager.memoryManager.addMemory({
          characterId: profile.id,
          type: "reflection",
          content: result.data.insight,
          gameTime,
          importance: 5,
          emotionalValence: result.data.emotionShift.valence,
          emotionalIntensity: Math.max(
            1,
            Math.abs(result.data.emotionShift.arousal) +
              Math.abs(result.data.emotionShift.valence),
          ),
          tags: ["micro_reflection", ...(result.data.tags || [])],
        });

        const state = this.characterManager.getState(profile.id);
        this.characterManager.updateState(profile.id, {
          emotionValence: Math.max(
            -5,
            Math.min(5, state.emotionValence + result.data.emotionShift.valence),
          ),
          emotionArousal: Math.max(
            0,
            Math.min(10, state.emotionArousal + result.data.emotionShift.arousal),
          ),
        });

        if (result.data.currentFocus) {
          this.worldManager.setGlobal(
            `current_focus:${profile.id}`,
            result.data.currentFocus,
          );
        }

        events.push({
          id: generateId(),
          gameDay: gameTime.day,
          gameTick: gameTime.tick,
          type: "reflection",
          actorId: profile.id,
          location: this.characterManager.getState(profile.id).location,
          data: {
            insights: [result.data.insight],
            emotionShift: result.data.emotionShift,
            currentFocus: result.data.currentFocus,
            scope: "micro",
          },
          tags: ["reflection", "micro_reflection", ...(result.data.tags || [])],
        });
      } catch (err) {
        console.error(`[SimEngine] Micro reflection error for ${profile.id}:`, err);
      }
    }

    return events;
  }

  private normalizeDecision(decision: ActionDecision, actionMenu?: string): ActionDecision {
    let { targetId, interactionId } = decision;
    if (!targetId) return decision;

    targetId =
      decision.actionType === "world_action"
        ? this.resolveWorldActionTargetId(targetId, actionMenu)
        : this.resolveId(targetId);
    if (interactionId) interactionId = this.resolveId(interactionId);

    return { ...decision, targetId, interactionId };
  }

  private resolveWorldActionTargetId(raw: string, actionMenu?: string): string {
    const trimmed = raw.trim();
    const exactAction = this.worldManager.getWorldAction(trimmed);
    if (exactAction) return exactAction.id;

    const menuNumberMatch = trimmed.match(/^#?(\d+)(?:[.)、\s]|$)/);
    const menuNumber = menuNumberMatch ? Number(menuNumberMatch[1]) : NaN;
    if (Number.isInteger(menuNumber) && menuNumber > 0) {
      const actionIdFromMenu = this.resolveWorldActionIdFromMenuNumber(menuNumber, actionMenu);
      if (actionIdFromMenu) return actionIdFromMenu;
    }

    for (const action of this.worldManager.getWorldActions()) {
      if (
        trimmed.includes(action.id) ||
        (action.name && trimmed.includes(action.name))
      ) {
        return action.id;
      }
    }

    return this.resolveId(trimmed);
  }

  private resolveWorldActionIdFromMenuNumber(menuNumber: number, actionMenu?: string): string | null {
    if (!actionMenu) return null;
    const line = actionMenu
      .split("\n")
      .find((candidate) => candidate.trim().startsWith(`${menuNumber}. `));
    if (!line || !line.includes("[world_action]")) return null;

    const match = line.match(/\(([^()]+)\)/);
    const actionId = match?.[1]?.trim();
    return actionId && this.worldManager.getWorldAction(actionId) ? actionId : null;
  }

  private resolveId(raw: string): string {
    const trimmed = raw.trim();

    for (const action of this.worldManager.getWorldActions()) {
      if (trimmed === action.id) return action.id;
    }
    for (const p of this.characterManager.getAllProfiles()) {
      if (trimmed === p.id) return p.id;
    }
    for (const loc of this.worldManager.getAllLocations()) {
      if (trimmed === loc.id) return loc.id;
    }
    for (const p of this.characterManager.getAllProfiles()) {
      if (trimmed.includes(p.id)) return p.id;
    }
    for (const loc of this.worldManager.getAllLocations()) {
      if (trimmed.includes(loc.id)) return loc.id;
    }
    for (const action of this.worldManager.getWorldActions()) {
      if (trimmed.includes(action.id)) return action.id;
    }
    for (const p of this.characterManager.getAllProfiles()) {
      if (trimmed.includes(p.name) || trimmed.includes(p.nickname)) return p.id;
    }
    for (const loc of this.worldManager.getAllLocations()) {
      if (trimmed.includes(loc.name)) return loc.id;
    }
    for (const action of this.worldManager.getWorldActions()) {
      if (trimmed.includes(action.name)) return action.id;
    }
    for (const loc of this.worldManager.getAllLocations()) {
      for (const obj of loc.objects) {
        if (trimmed === obj.id || trimmed.includes(obj.id)) return obj.id;
        for (const inter of obj.interactions) {
          if (trimmed === inter.id || trimmed.includes(inter.id)) return inter.id;
        }
      }
    }

    return trimmed;
  }

  private prepareCharacterForTick(
    charId: string,
    gameTime: GameTime,
    absNow: number,
    events: SimulationEvent[],
  ): boolean {
    let state = this.characterManager.getState(charId);

    if (
      state.currentAction &&
      state.currentAction !== "in_conversation" &&
      absNow >= state.actionEndTick
    ) {
      events.push(
        ...completeAction(
          charId,
          this.worldManager,
          this.characterManager,
          gameTime,
        ),
      );
      state = this.characterManager.getState(charId);
    }

    if (state.currentAction) {
      return false;
    }

    return true;
  }

  private async buildTickIntents(
    charIds: string[],
    gameTime: GameTime,
    events: SimulationEvent[],
  ): Promise<Map<string, TickIntent>> {
    const results = await Promise.allSettled(
      charIds.map(async (charId) => {
        const perception = buildPerception(
          charId,
          this.worldManager,
          this.characterManager,
          gameTime,
        );

        this.maybeGenerateObservationMemory(charId, perception, gameTime, events);

        const actionMenu = buildActionMenu(
          charId,
          perception,
          this.worldManager,
          this.characterManager,
        );
        const rawDecision = await this.decisionMaker.makeDecision(
          charId,
          perception,
          actionMenu,
          gameTime,
        );
        const decision = this.normalizeDecision(rawDecision, actionMenu);
        const intent: TickIntent = { decision };
        return [charId, intent] as const;
      }),
    );

    const intents = new Map<string, TickIntent>();
    for (const result of results) {
      if (result.status === "fulfilled") {
        intents.set(result.value[0], result.value[1]);
      } else {
        console.error("[SimEngine] Decision wave error:", result.reason);
      }
    }
    return intents;
  }

  private reconcileDialogueSessions(): DialogueSession[] {
    const sessions = this.worldManager.listDialogueSessions();
    const activeCharacterIds = new Set<string>();
    const activeSessions: DialogueSession[] = [];

    for (const session of sessions) {
      try {
        const [charA, charB] = session.participants;
        this.characterManager.getState(charA);
        this.characterManager.getState(charB);

        if (session.status !== "active") {
          this.worldManager.deleteDialogueSession(session.id);
          continue;
        }

        activeCharacterIds.add(charA);
        activeCharacterIds.add(charB);
        activeSessions.push({ ...session, turnsThisTick: 0 });
      } catch {
        this.worldManager.deleteDialogueSession(session.id);
      }
    }

    for (const state of this.characterManager.getAllStates()) {
      if (
        state.currentAction === "in_conversation" &&
        !activeCharacterIds.has(state.characterId)
      ) {
        this.characterManager.updateState(state.characterId, {
          currentAction: null,
          currentActionTarget: null,
          actionStartTick: 0,
          actionEndTick: 0,
        });
      }
    }

    return activeSessions;
  }

  private selectDialogueSessions(params: {
    allChars: { id: string }[];
    gameTime: GameTime;
    activeSessions: DialogueSession[];
    dialogueIntentByInitiator: Map<string, ActionDecision>;
    absNow: number;
  }): DialogueSession[] {
    const {
      allChars,
      gameTime,
      activeSessions,
      dialogueIntentByInitiator,
      absNow,
    } = params;
    const selected: DialogueSession[] = [];
    const reservedChars = new Set<string>();

    for (const session of activeSessions) {
      const [charA, charB] = session.participants;
      if (!reservedChars.has(charA) && !reservedChars.has(charB)) {
        reservedChars.add(charA);
        reservedChars.add(charB);
        selected.push({
          ...session,
          location: this.characterManager.getState(charA).location,
          turnsThisTick: 0,
        });
      }
    }

    for (const char of allChars) {
      const decision = dialogueIntentByInitiator.get(char.id);
      if (!decision || !decision.targetId) continue;
      if (reservedChars.has(char.id) || reservedChars.has(decision.targetId)) {
        continue;
      }
      if (!this.canStartDialogue(char.id, decision.targetId)) continue;

      const session = this.createDialogueSession({
        initiatorId: char.id,
        responderId: decision.targetId,
        motivation: decision.reason,
        gameTime,
        absNow,
      });
      reservedChars.add(char.id);
      reservedChars.add(decision.targetId);
      selected.push(session);
    }

    return selected;
  }

  private canStartDialogue(charA: string, charB: string): boolean {
    if (charA === charB) return false;
    if (!this.isKnownCharacter(charB)) return false;
    // 不把被控角色作为 AI 对话对象（其状态不被 tick 改动，WX-MOVE-REQ-003）。
    if (this.controlledIds.has(charB)) return false;
    if (this.worldManager.findDialogueSessionByParticipants(charA, charB)) {
      return false;
    }

    const stateA = this.characterManager.getState(charA);
    const stateB = this.characterManager.getState(charB);
    const initiatorProfile = this.characterManager.getProfile(charA);
    if (!this.canProfileInitiateDialogue(initiatorProfile, stateA.location)) {
      return false;
    }
    return (
      !stateA.currentAction &&
      stateB.currentAction !== "in_conversation" &&
      this.areStatesDialogueCompatible(stateA, stateB)
    );
  }

  private isSessionContinuable(session: DialogueSession): boolean {
    const [charA, charB] = session.participants;
    const stateA = this.characterManager.getState(charA);
    const stateB = this.characterManager.getState(charB);
    return (
      stateA.currentAction === "in_conversation" &&
      stateB.currentAction === "in_conversation" &&
      this.areStatesDialogueCompatible(stateA, stateB)
    );
  }

  private areStatesDialogueCompatible(
    stateA: { location: string; mainAreaPointId?: string | null },
    stateB: { location: string; mainAreaPointId?: string | null },
  ): boolean {
    if (stateA.location !== stateB.location) return false;
    if (stateA.location !== "main_area") return true;
    // main_area can cover a large public space. Only start speaking in-place
    // when the point graph says the two characters are already nearby.
    return this.worldManager.areMainAreaPointsCloseEnoughForDialogueStart(
      stateA.mainAreaPointId,
      stateB.mainAreaPointId,
    );
  }

  private buildMoveTowardDialogueTargetDecision(
    charId: string,
    decision: ActionDecision,
  ): ActionDecision | null {
    if (!decision.targetId || !this.isKnownCharacter(decision.targetId)) {
      return null;
    }

    const stateA = this.characterManager.getState(charId);
    const stateB = this.characterManager.getState(decision.targetId);
    if (stateA.location !== "main_area" || stateB.location !== "main_area") {
      return null;
    }
    if (
      this.worldManager.areMainAreaPointsCloseEnoughForDialogueStart(
        stateA.mainAreaPointId,
        stateB.mainAreaPointId,
      )
    ) {
      return null;
    }
    if (!stateB.mainAreaPointId || stateA.mainAreaPointId === stateB.mainAreaPointId) {
      return null;
    }

    // Preserve the original "main_area characters may choose to talk" design:
    // far or disconnected targets become an explicit movement first. The
    // client can then walk normally, or use its fade-transport fallback if the
    // generated map has an accidental island.
    const targetProfile = this.characterManager.getProfile(decision.targetId);
    return {
      ...decision,
      actionType: "move_within_main_area",
      targetId: `main_area_point:${stateB.mainAreaPointId}`,
      reason: `先靠近${targetProfile.name}再对话。${decision.reason}`,
    };
  }

  private isKnownCharacter(charId: string): boolean {
    return this.characterManager.getAllProfiles().some((profile) => profile.id === charId);
  }

  private canProfileInitiateDialogue(
    profile: { anchor?: { type: string; targetId: string } },
    currentLocation: string,
  ): boolean {
    if (!profile.anchor) return true;
    return (
      profile.anchor.type === "region" &&
      currentLocation !== "main_area" &&
      currentLocation === profile.anchor.targetId
    );
  }

  private createDialogueSession(params: {
    initiatorId: string;
    responderId: string;
    motivation: string;
    gameTime: GameTime;
    absNow: number;
  }): DialogueSession {
    const { initiatorId, responderId, motivation, gameTime, absNow } = params;
    this.interruptCharacterForDialogue(initiatorId);
    this.interruptCharacterForDialogue(responderId);
    const session: DialogueSession = {
      id: generateId(),
      participants: [initiatorId, responderId],
      location: this.characterManager.getState(initiatorId).location,
      startedAt: gameTime,
      lastUpdatedAt: gameTime,
      status: "active",
      nextSpeaker: initiatorId,
      transcript: [],
      turnsThisTick: 0,
      totalTurns: 0,
      initiatorId,
      motivation,
      tags: [],
    };

    this.worldManager.saveDialogueSession(session);
    this.characterManager.updateState(initiatorId, {
      currentAction: "in_conversation",
      currentActionTarget: responderId,
      actionStartTick: absNow,
      actionEndTick: 0,
    });
    this.characterManager.updateState(responderId, {
      currentAction: "in_conversation",
      currentActionTarget: initiatorId,
      actionStartTick: absNow,
      actionEndTick: 0,
    });
    return session;
  }

  private interruptCharacterForDialogue(charId: string): void {
    const state = this.characterManager.getState(charId);
    if (!state.currentAction || state.currentAction === "in_conversation") {
      return;
    }

    const targetId = state.currentActionTarget;
    if (targetId && !targetId.startsWith(WORLD_ACTION_TARGET_PREFIX)) {
      this.worldManager.characterStopUsingObject(targetId, charId);
    }

    this.characterManager.updateState(charId, {
      currentAction: null,
      currentActionTarget: null,
      actionStartTick: 0,
      actionEndTick: 0,
    });
  }

  private async runDialogueSession(
    session: DialogueSession,
    gameTime: GameTime,
    absNow: number,
  ): Promise<SimulationEvent[]> {
    const events: SimulationEvent[] = [];
    let workingSession = { ...session, turnsThisTick: 0 };
    try {
      if (!this.isSessionContinuable(workingSession)) {
        workingSession.endReason =
          workingSession.endReason ?? "双方已不再处于可继续对话状态";
        const finalDialogue = await this.dialogueGenerator.finalizeDialogueSession({
          session: workingSession,
          gameTime,
        });
        events.push(
          this.dialogueCompleteToEvent(workingSession, finalDialogue, gameTime),
        );
        this.finishDialogueSession(workingSession, absNow);
        return events;
      }

      while (workingSession.turnsThisTick < MAX_DIALOGUE_TURNS_PER_TICK) {
        const generated = await this.dialogueGenerator.generateNextTurn({
          session: workingSession,
          gameTime,
        });
        const turnIndexStart = workingSession.transcript.length;

        workingSession.transcript = [...workingSession.transcript, generated.turn];
        workingSession.turnsThisTick += 1;
        workingSession.totalTurns += 1;
        workingSession.lastUpdatedAt = gameTime;
        workingSession.tags = Array.from(
          new Set([...workingSession.tags, ...generated.tags]),
        );

        events.push(
          this.dialogueTurnToEvent(
            workingSession,
            generated.turn,
            turnIndexStart,
            gameTime,
          ),
        );

        if (!generated.shouldContinue) {
          workingSession.endReason = generated.endReason ?? "自然结束";
          const finalDialogue = await this.dialogueGenerator.finalizeDialogueSession({
            session: workingSession,
            gameTime,
          });
          events.push(
            this.dialogueCompleteToEvent(workingSession, finalDialogue, gameTime),
          );
          this.finishDialogueSession(workingSession, absNow);
          return events;
        }

        const [charA, charB] = workingSession.participants;
        workingSession.nextSpeaker =
          generated.suggestedNextSpeaker &&
          workingSession.participants.includes(generated.suggestedNextSpeaker)
            ? generated.suggestedNextSpeaker
            : generated.turn.speaker === charA
              ? charB
              : charA;
      }

      this.worldManager.saveDialogueSession(workingSession);
      return events;
    } catch (error) {
      console.warn(
        `[SimEngine] Aborting broken dialogue session ${workingSession.id}:`,
        error,
      );
      this.cleanupBrokenDialogueSession(workingSession);
      return events;
    }
  }

  private cleanupBrokenDialogueSession(session: DialogueSession): void {
    this.worldManager.deleteDialogueSession(session.id);
    for (const charId of session.participants) {
      try {
        const state = this.characterManager.getState(charId);
        if (state.currentAction !== "in_conversation") continue;
        this.characterManager.updateState(charId, {
          currentAction: null,
          currentActionTarget: null,
          actionStartTick: 0,
          actionEndTick: 0,
        });
      } catch {
        // Best-effort cleanup only. If state is already missing, dropping the
        // stale dialogue session prevents repeated runtime failures.
      }
    }
  }

  private finishDialogueSession(session: DialogueSession, absNow: number): void {
    this.worldManager.deleteDialogueSession(session.id);
    const idleDuration = 1 + Math.floor(Math.random() * 2);

    for (const charId of session.participants) {
      this.characterManager.updateState(charId, {
        currentAction: "post_dialogue",
        currentActionTarget: null,
        actionStartTick: absNow,
        actionEndTick: absNow + idleDuration,
      });
    }
  }

  private async closeAllActiveDialogues(
    gameTime: GameTime,
    absNow: number,
  ): Promise<SimulationEvent[]> {
    const events: SimulationEvent[] = [];
    const sessions = this.reconcileDialogueSessions();

    const results = await Promise.allSettled(
      sessions.map(async (session) => {
        session.endReason = "一天结束，对话终止";
        const finalDialogue = await this.dialogueGenerator.finalizeDialogueSession({
          session,
          gameTime,
        });
        return { session, finalDialogue };
      })
    );

    for (let i = 0; i < sessions.length; i++) {
      const session = sessions[i];
      const result = results[i];
      if (result.status === "fulfilled") {
        const { finalDialogue } = result.value;
        events.push(this.dialogueCompleteToEvent(session, finalDialogue, gameTime));
      } else {
        console.error(`[SimEngine] Error closing dialogue ${session.id} at day end:`, result.reason);
      }
      this.finishDialogueSession(session, absNow);
    }

    return events;
  }

  private dialogueTurnToEvent(
    session: DialogueSession,
    turn: DialogueTurn,
    turnIndexStart: number,
    gameTime: GameTime,
  ): SimulationEvent {
    const targetId = session.participants.find((id) => id !== turn.speaker);
    const data: DialogueEventData = {
      conversationId: session.id,
      phase: "turn",
      turns: [turn],
      turnIndexStart,
      isFinal: false,
      participants: [...session.participants],
    };

    return {
      id: generateId(),
      gameDay: gameTime.day,
      gameTick: gameTime.tick,
      type: "dialogue",
      actorId: turn.speaker,
      targetId,
      location: session.location,
      data,
      innerMonologue: turn.innerMonologue,
      tags: [...session.tags],
    };
  }

  private dialogueCompleteToEvent(
    session: DialogueSession,
    dialogue: DialogueResult,
    gameTime: GameTime,
  ): SimulationEvent {
    const data: DialogueEventData = {
      conversationId: session.id,
      phase: "complete",
      turns: dialogue.turns,
      turnIndexStart: 0,
      isFinal: true,
      participants: dialogue.participants,
      memoriesGenerated: dialogue.memoriesGenerated,
      endReason: dialogue.endReason,
    };

    return {
      id: generateId(),
      gameDay: gameTime.day,
      gameTick: gameTime.tick,
      type: "dialogue",
      actorId: dialogue.participants[0],
      targetId: dialogue.participants[1],
      location: session.location,
      data,
      tags: dialogue.tags,
    };
  }

  private async evaluateRecentMemories(gameTime: GameTime): Promise<void> {
    const allProfiles = this.characterManager.getAllProfiles();
    const pendingMemories: { id: string; content: string }[] = [];

    for (const profile of allProfiles) {
      const memories = this.characterManager.memoryManager.getMemoriesByDay(
        profile.id,
        gameTime.day,
      );
      for (const m of memories) {
        if (m.gameTick === gameTime.tick && m.importance === 5 && m.type !== "reflection") {
          pendingMemories.push({ id: m.id, content: m.content });
        }
      }
    }

    if (pendingMemories.length === 0) return;

    try {
      const messages = this.promptBuilder.buildMemoryEvalMessages({
        memories: pendingMemories,
      });
      const result = await this.llmClient.call({
        messages,
        schema: MemoryEvalSchema,
        options: { taskType: "memory_eval" },
      });

      for (const evaluation of result.data.evaluations) {
        try {
          memoryStore.updateMemory(evaluation.memoryId, {
            importance: evaluation.importance,
            emotionalValence: evaluation.emotionalValence,
            emotionalIntensity: evaluation.emotionalIntensity,
            tags: evaluation.tags,
          });
        } catch {
          // memory may not exist
        }
      }

      this.characterManager.memoryManager.clearCache();
    } catch (err) {
      console.error("[SimEngine] Memory evaluation error:", err);
    }
  }

  private scheduleRecentMemoryEvaluation(gameTime: GameTime): void {
    const queuedTime = { ...gameTime };

    this.memoryEvalQueue = this.memoryEvalQueue
      .catch(() => undefined)
      .then(async () => {
        await this.evaluateRecentMemories(queuedTime);
      })
      .catch((err) => {
        console.error("[SimEngine] Background memory evaluation error:", err);
      });
  }

  private async runReflection(
    gameTime: GameTime,
  ): Promise<SimulationEvent[]> {
    const events: SimulationEvent[] = [];
    const profiles = this.characterManager.getAllProfiles();

    const results = await Promise.allSettled(
      profiles.map(async (profile) => {
        const todayMemories =
          this.characterManager.memoryManager.getMemoriesByDay(
            profile.id,
            gameTime.day,
          );

        if (todayMemories.length < 3) return null;

        const recentMemoriesText = todayMemories
          .map((m) => `- [${m.id}] ${m.content}`)
          .join("\n");

        const messages = this.promptBuilder.buildReflectionMessages({
          profile,
          gameDay: gameTime.day,
          recentMemories: recentMemoriesText,
        });

        const result = await this.llmClient.call({
          messages,
          schema: ReflectionSchema,
          options: { taskType: "reflection", characterId: profile.id },
        });

        for (const insight of result.data.insights) {
          this.characterManager.memoryManager.addMemory({
            characterId: profile.id,
            type: "reflection",
            content: insight.content,
            gameTime,
            importance: insight.importance,
            emotionalValence: 0,
            emotionalIntensity: 0,
            tags: insight.tags,
          });

          for (const refId of insight.relatedMemoryIds) {
            try {
              const refMem = memoryStore.getMemory(refId);
              memoryStore.updateMemory(refId, {
                decayFactor: refMem.decayFactor * 0.3,
              });
            } catch {
              // referenced memory may not exist
            }
          }
        }

        const state = this.characterManager.getState(profile.id);
        const shift = result.data.emotionShift;
        this.characterManager.updateState(profile.id, {
          emotionValence: Math.max(
            -5,
            Math.min(5, state.emotionValence + shift.valence),
          ),
          emotionArousal: Math.max(
            0,
            Math.min(10, state.emotionArousal + shift.arousal),
          ),
        });

        if (result.data.currentFocus) {
          this.worldManager.setGlobal(
            `current_focus:${profile.id}`,
            result.data.currentFocus,
          );
        }

        return {
          id: generateId(),
          gameDay: gameTime.day,
          gameTick: gameTime.tick,
          type: "reflection" as const,
          actorId: profile.id,
          location: state.location,
          data: {
            insights: result.data.insights.map((i) => i.content),
            emotionShift: result.data.emotionShift,
          },
          tags: ["reflection", "end_of_day"],
        };
      })
    );

    for (let i = 0; i < profiles.length; i++) {
      const result = results[i];
      if (result.status === "fulfilled") {
        if (result.value) {
          events.push(result.value);
        }
      } else {
        console.error(`[SimEngine] Reflection error for ${profiles[i].id}:`, result.reason);
      }
    }

    return events;
  }

  private maybeGenerateObservationMemory(
    charId: string,
    perception: Perception,
    gameTime: GameTime,
    events: SimulationEvent[],
  ): void {
    const OBSERVATION_CHANCE = 0.2;
    for (const c of perception.charactersHere) {
      if (!c.emotionLabel) continue;
      if (Math.random() >= OBSERVATION_CHANCE) continue;

      const content = `在${perception.currentLocation}看到${c.name}${c.currentAction ? "正在" + c.currentAction : ""}，看起来${c.emotionLabel}`;
      this.characterManager.memoryManager.addMemory({
        characterId: charId,
        type: "observation",
        content,
        gameTime,
        importance: 4,
        emotionalValence: 0,
        emotionalIntensity: 2,
        relatedCharacters: [c.id],
        relatedLocation: this.characterManager.getState(charId).location,
        tags: ["observation", "emotion_noticed"],
      });

      events.push({
        id: generateId(),
        gameDay: gameTime.day,
        gameTick: gameTime.tick,
        type: "memory_formed",
        actorId: charId,
        targetId: c.id,
        location: this.characterManager.getState(charId).location,
        data: { memoryType: "observation", content },
        tags: ["observation"],
      });
    }
  }

  private runEndOfDayDecay(gameTime: GameTime): void {
    for (const profile of this.characterManager.getAllProfiles()) {
      try {
        this.characterManager.memoryManager.processMemoryDecay(
          profile.id,
          gameTime.day,
        );
        this.characterManager.memoryManager.processMemoryConsolidation(
          profile.id,
        );
      } catch (err) {
        console.error(
          `[SimEngine] Memory decay error for ${profile.id}:`,
          err,
        );
      }
    }
  }
}
