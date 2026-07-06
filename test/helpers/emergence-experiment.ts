// test/helpers/emergence-experiment.ts
// WX-EXP-REQ-001/002/003（spec/022）——活小镇第三步·涌现实验共用 harness。
//
// `runEmergenceExperiment(opts)`：斯坦福 Generative Agents 范式的「种子注入 → 跑 N 游戏日 →
// 批量访谈 → 度量」实验循环，三个验收实验（酒吧之夜口口相传 / 关系图密度 / 坏名声传播）共用：
//
//   1. bootstrapOfflineWorld（离线确定性：固定 Date.now、seeded Math.random、seeded
//      crypto.getRandomValues → nanoid id 逐 run 一致、fetch 计数桩、文件 DB 支持跨日快照）；
//   2. 生产等价接线：seedFromWorldConfig（出生关系）+ 每 tick scanHearsayForRelationshipPenalties
//      + scanAndApplyNewEvents（镜像 index.ts 路由层的 tick_events 订阅 + 读路径水位线扫描，
//      本 harness 不 import server/src/index.ts）；
//   3. 种子注入镜像 POST /api/god/whisper 的 addMemory 路径（type/importance/tags 同款）；
//   4. 推进 N 游戏日：循环既有 simulateTick 直到目标日 tick0（fast-forward-core 同款语义与
//      硬上限防死循环）；
//   5. 批量访谈走**真实 sandbox-chat 路由**（express + supertest + appContext 接线）+ 确定性
//      「回声」LLM 替身：回复 = 组装后的完整 prompt 文本。prompt 中的记忆块来自角色**自己的**
//      retrieveMemories 检索（sandbox-chat.ts 真实代码路径），因此「回复是否命中话题关键词」
//      是对「问得出来/问不出来」的行为级断言，不是只查库。
//   6. 产出可序列化、**无随机 id、无本机绝对路径**的结果对象：同 seed 两跑 JSON 逐字节一致。
//
// 红线：不 import 被禁改模块的私有实现；只调公开导出；LLM 替身只回显 prompt，不写任何状态。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { bootstrapOfflineWorld, type OfflineWorld } from "./world-harness.js";
import type { DiffusionResult } from "../../server/src/api/routes/diffusion.js";

// 注意：server 端模块**一律动态 import**（在 bootstrapOfflineWorld chdir 到 server 目录之后）。
// config-loader 在模块顶层用 process.cwd() 计算 CONFIGS_DIR（world-harness.ts 同款约束）——
// 若本 helper 顶层静态 import 任何会传递触达 config-loader 的模块（app-context → world-manager 等），
// 它会以仓库根 cwd 被缓存，随后 promptBuilder.initialize() 找不到 prompts 目录。
async function loadServerModules() {
  const [
    diffusion,
    memoryStore,
    relationshipStore,
    relationshipListener,
    coreRelationship,
    appContextModule,
    sandboxChat,
    dbModule,
  ] = await Promise.all([
    import("../../server/src/api/routes/diffusion.js"),
    import("../../server/src/store/memory-store.js"),
    import("../../server/src/store/relationship-store.js"),
    import("../../server/src/simulation/relationship-listener.js"),
    import("../../server/src/core/relationship.js"),
    import("../../server/src/services/app-context.js"),
    import("../../server/src/api/routes/sandbox-chat.js"),
    import("../../server/src/store/db.js"),
  ]);
  return {
    deriveDiffusion: diffusion.deriveDiffusion,
    memoryStore,
    relationshipStore,
    scanAndApplyNewEvents: relationshipListener.scanAndApplyNewEvents,
    scanHearsayForRelationshipPenalties: relationshipListener.scanHearsayForRelationshipPenalties,
    parseAttackMemoryTags: coreRelationship.parseAttackMemoryTags,
    appContext: appContextModule.appContext,
    sandboxChatRouter: sandboxChat.default,
    getDb: dbModule.getDb,
  };
}

type ServerModules = Awaited<ReturnType<typeof loadServerModules>>;

/** 种子注入（镜像 POST /api/god/whisper：type=observation、tags 自动含 god/whisper）。 */
export interface EmergenceProbeSpec {
  characterId: string;
  content: string;
  /** 1..10；酒吧之夜实验要求 ≥8。 */
  importance: number;
  /** 扩散度量用 tag（`GET /api/diffusion/:tag` 的检索键）。 */
  tag: string;
}

export interface EmergenceInterviewSpec {
  /** 逐 NPC 访谈的提问（进入 sandbox-chat 的 message，其分词决定记忆检索关键词）。 */
  question: string;
  /** 断言关键词：回声回复中含它 ⇔ 该 NPC 自己的记忆检索浮出了这条信息。 */
  keyword: string;
  /** 调试/证据用：结果中附带回声回复全文（默认关——回复很长，且断言只需 keywordHit）。 */
  includeReplyText?: boolean;
}

export interface EmergenceExperimentOpts {
  worldDir: string;
  seed: number;
  /** 推进多少个完整游戏日（0 = 只做 setup/注入/访谈，不推进 tick）。 */
  days: number;
  probes: EmergenceProbeSpec[];
  interview?: EmergenceInterviewSpec;
  /**
   * 场景脚本钩子：在注入 probes 之前执行（如经命令层发起攻击、追加世界配置）。
   * 只允许经公开命令/服务/store API 改状态——LLM 与私有引擎内部不可用。
   */
  setup?: (world: OfflineWorld) => void | Promise<void>;
}

export interface EmergenceDensityPoint {
  mutualPairs: number;
  possiblePairs: number;
  density: number;
}

export interface EmergenceInterviewResult {
  characterId: string;
  keywordHit: boolean;
  /**
   * 仅 includeReplyText 时存在（调试/证据用，不进两跑逐字节比较面）。
   * 说明（spec/022 如实记录）：回声回复=完整 prompt，其记忆块的**同分记忆**（importance/
   * recency 完全并列的日常寒暄 hearsay）在 top-K 排序中的取舍受引擎内部并发交错影响，
   * 逐 run 可能选中不同的同分寒暄条目；所有验收度量（扩散/代际/命中/密度/关系）不受影响
   * 且逐字节稳定，故结果对象只收录 keywordHit，不收录回复长度/全文。
   */
  replyText?: string;
}

export interface EmergenceExperimentResult {
  world: string; // basename（不泄漏本机绝对路径）
  seed: number;
  days: number;
  characterIds: string[];
  ticksAdvanced: number;
  endTime: { day: number; tick: number };
  dialoguesByDay: Record<string, number>;
  /** 每日去重后的对话无向对（"a+b" 形式，字典序）。 */
  dialoguePairsByDay: Record<string, string[]>;
  /** 每个已完成游戏日结束时的关系图密度（互相 familiarity>0 的无向边 / C(n,2)）。 */
  densityByDay: Record<string, EmergenceDensityPoint>;
  diffusion: Record<string, DiffusionResult>;
  interviews: EmergenceInterviewResult[];
  relationships: Array<{
    fromId: string;
    toId: string;
    affinity: number;
    familiarity: number;
    label: string;
  }>;
  hearsayPenaltiesApplied: number;
  /** 持有「攻击语义 hearsay」（tags 可解析出施暴者/受害者）的角色 id（字典序）。 */
  attackHearsayHolders: string[];
  fetchCalls: number;
}

/** 互相 familiarity>0 构无向图的密度（WX-EXP-REQ-002 的度量定义）。 */
export function computeMutualFamiliarityDensity(
  edges: Array<{ fromId: string; toId: string; familiarity: number }>,
  characterCount: number,
): EmergenceDensityPoint {
  const directed = new Set<string>();
  for (const e of edges) {
    if (e.familiarity > 0) directed.add(`${e.fromId}->${e.toId}`);
  }
  const pairs = new Set<string>();
  for (const e of edges) {
    if (e.familiarity > 0 && directed.has(`${e.toId}->${e.fromId}`)) {
      pairs.add([e.fromId, e.toId].sort().join("+"));
    }
  }
  const possiblePairs = (characterCount * (characterCount - 1)) / 2;
  return {
    mutualPairs: pairs.size,
    possiblePairs,
    density: possiblePairs > 0 ? pairs.size / possiblePairs : 0,
  };
}

/** 逐 NPC sandbox-chat 访谈（真实路由 + 回声 LLM 替身）。导出供实验单独调用。 */
export async function interviewAllCharacters(
  world: OfflineWorld,
  spec: EmergenceInterviewSpec,
  mods?: ServerModules,
): Promise<EmergenceInterviewResult[]> {
  const { appContext, sandboxChatRouter } = mods ?? (await loadServerModules());
  // 把 bootstrap 好的 managers 接到 appContext 单例（sandbox-chat.ts 从它取依赖）。
  appContext.worldManager = world.worldManager;
  appContext.characterManager = world.characterManager;
  appContext.promptBuilder = world.promptBuilder;
  // 回声替身：回复=完整 prompt 文本。记忆块由 sandbox-chat.ts 用角色自己的
  // retrieveMemories 真实检索注入 prompt，因此 keywordHit ⇔ 检索浮出了该信息。
  appContext.llmClient = {
    call: async (params: { messages: Array<{ content: string }> }) => ({
      data: { reply: params.messages.map((m) => m.content).join("\n") },
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      model: "echo-stub",
      durationMs: 0,
    }),
  } as unknown as typeof appContext.llmClient;

  const app = express();
  app.use(express.json());
  app.use("/api/sandbox/chat", sandboxChatRouter);

  const ids: string[] = world.characterManager
    .getAllProfiles()
    .map((p: { id: string }) => p.id)
    .sort();

  const results: EmergenceInterviewResult[] = [];
  for (const characterId of ids) {
    const started = await request(app)
      .post("/api/sandbox/chat/start")
      .send({ characterId, userIdentity: "镇上来的说书人" });
    if (started.status !== 200) {
      throw new Error(`sandbox-chat start failed for ${characterId}: ${started.status}`);
    }
    const replied = await request(app)
      .post("/api/sandbox/chat/message")
      .send({ sessionId: started.body.sessionId, message: spec.question });
    if (replied.status !== 200) {
      throw new Error(`sandbox-chat message failed for ${characterId}: ${replied.status}`);
    }
    const reply: string = replied.body.reply ?? "";
    results.push({
      characterId,
      keywordHit: reply.includes(spec.keyword),
      ...(spec.includeReplyText ? { replyText: reply } : {}),
    });
    await request(app)
      .post("/api/sandbox/chat/close")
      .send({ sessionId: started.body.sessionId });
  }
  return results;
}

/**
 * 涌现实验主入口。全程离线（fetchCalls 断言由调用方做，结果里带 fetchCalls）；
 * 同 worldDir + 同 seed + 同 opts → 结果 JSON 逐字节一致（无随机 id 泄入结果）。
 */
export async function runEmergenceExperiment(
  opts: EmergenceExperimentOpts,
): Promise<EmergenceExperimentResult> {
  const prevGate = process.env.WX_AGENT_BRAIN;
  process.env.WX_AGENT_BRAIN = "1";

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "wx-emergence-"));
  const world = await bootstrapOfflineWorld({
    worldDir: opts.worldDir,
    seed: opts.seed,
    dbPath: path.join(tmpDir, "world.db"),
    seedIds: true,
  });
  // bootstrap 已 chdir 到 server 目录——此时（且只在此后）加载 server 端模块。
  const mods = await loadServerModules();
  const {
    deriveDiffusion,
    memoryStore,
    relationshipStore,
    scanAndApplyNewEvents,
    scanHearsayForRelationshipPenalties,
    parseAttackMemoryTags,
  } = mods;

  try {
    // 生产等价：出生关系懒播种（api/routes/relationships.ts 的首次请求路径同款，幂等）。
    relationshipStore.seedFromWorldConfig(opts.worldDir, world.worldManager.getCurrentTime());

    if (opts.setup) await opts.setup(world);

    // 场景脚本可能经命令层落了事件（如 /api/attack 的 combat-service.attack）——
    // 先结算一轮（镜像读路径水位线扫描），保证 tick 推进从干净水位开始。
    let hearsayPenaltiesApplied = scanHearsayForRelationshipPenalties().applied;
    scanAndApplyNewEvents();

    // 种子注入（镜像 POST /api/god/whisper 的 addMemory 契约）。
    const gameTime0 = world.worldManager.getCurrentTime();
    for (const probe of opts.probes) {
      world.characterManager.memoryManager.addMemory({
        characterId: probe.characterId,
        type: "observation",
        content: probe.content,
        gameTime: gameTime0,
        importance: probe.importance,
        emotionalValence: 0,
        emotionalIntensity: 4,
        tags: ["god", "whisper", probe.tag],
      });
    }
    world.characterManager.memoryManager.clearCache();

    const characterIds: string[] = world.characterManager
      .getAllProfiles()
      .map((p: { id: string }) => p.id)
      .sort();

    // 推进 N 游戏日（fast-forward-core 同款语义：到目标日 tick0 为止 + 硬上限防死循环）。
    const startDay = gameTime0.day;
    const targetDay = startDay + opts.days;
    const maxLoops = opts.days * 1000 + 1;
    let ticksAdvanced = 0;
    const dialoguesByDay: Record<string, number> = {};
    const dialoguePairsByDay: Record<string, Set<string>> = {};
    const densityByDay: Record<string, EmergenceDensityPoint> = {};

    while (world.worldManager.getCurrentTime().day < targetDay && ticksAdvanced < maxLoops) {
      const events = await world.engine.simulateTick();
      ticksAdvanced++;

      for (const e of events) {
        if (e.type === "dialogue" && e.data?.phase === "complete") {
          const dayKey = String(e.gameDay);
          dialoguesByDay[dayKey] = (dialoguesByDay[dayKey] ?? 0) + 1;
          const participants: string[] = Array.isArray(e.data?.participants)
            ? e.data.participants
            : [e.actorId, e.targetId].filter(Boolean);
          if (participants.length === 2) {
            (dialoguePairsByDay[dayKey] ??= new Set()).add([...participants].sort().join("+"));
          }
        }
      }

      // 生产等价接线：先消费本 tick 新增的攻击语义 hearsay（计数），再做事件水位线扫描
      // （其内部的 hearsay 扫描此时已无新行，幂等去重保证不重复计）。
      hearsayPenaltiesApplied += scanHearsayForRelationshipPenalties().applied;
      scanAndApplyNewEvents();

      const now = world.worldManager.getCurrentTime();
      if (now.tick === 0 && now.day > startDay) {
        // 刚跨日：记录上一游戏日终的关系图密度。
        densityByDay[String(now.day - 1)] = computeMutualFamiliarityDensity(
          relationshipStore.getAllRelationships(),
          characterIds.length,
        );
      }
    }

    // 排干引擎的 fire-and-forget 异步尾巴（日终 scheduleDailySummary 的 void promise、
    // memoryEvalQueue 尾部等）：它们若悬挂到本进程的下一次实验（同进程两跑/证据采集脚本），
    // 会把写入落进**下一个**世界的 DB 并消耗其播种 id 流（实测触发 events.id/memories.id
    // UNIQUE 冲突）。做法：轮询 events+memories 行数直到「连续 8 次、每次间隔 80ms 无新写入」
    // 判定安静（真实计时器不受 Date.now 冻结影响；等待只影响耗时，不影响确定性状态）。
    {
      const countRows = (): number => {
        const row = mods
          .getDb()
          .prepare(
            "SELECT (SELECT COUNT(*) FROM events) + (SELECT COUNT(*) FROM memories) AS n",
          )
          .get() as { n: number };
        return row.n;
      };
      let stablePolls = 0;
      let lastCount = countRows();
      while (stablePolls < 8) {
        await new Promise<void>((resolve) => setTimeout(resolve, 80));
        const n = countRows();
        if (n === lastCount) {
          stablePolls++;
        } else {
          stablePolls = 0;
          lastCount = n;
        }
      }
    }

    // 扩散度量（DI：deriveDiffusion 纯函数 + store 查询，等价 GET /api/diffusion/:tag）。
    const diffusion: Record<string, DiffusionResult> = {};
    for (const probe of opts.probes) {
      const rawMems = memoryStore.getMemoriesByTag(probe.tag);
      if (process.env.WX_DIR_TRACE) {
        // eslint-disable-next-line no-console
        console.error(
          `[TRACE-MEM] tag=${probe.tag} count=${rawMems.length} ${JSON.stringify(
            rawMems.map((m) => ({ id: m.id, char: m.characterId, day: m.gameDay, tick: m.gameTick, gen: (m as any).generation, via: (m as any).viaCharacterId })),
          )}`,
        );
      }
      diffusion[probe.tag] = deriveDiffusion(probe.tag, rawMems);
    }

    const interviews = opts.interview
      ? await interviewAllCharacters(world, opts.interview, mods)
      : [];

    // 攻击语义 hearsay 持有者（WX-EXP-REQ-003 的「同样听说」证据面）。
    const attackHearsayHolders = characterIds.filter((id) =>
      memoryStore
        .getMemoriesByCharacter(id)
        .some((m) => m.type === "hearsay" && parseAttackMemoryTags(m.tags) !== null),
    );

    const relationships = relationshipStore
      .getAllRelationships()
      .map((r) => ({
        fromId: r.fromId,
        toId: r.toId,
        affinity: r.affinity,
        familiarity: r.familiarity,
        label: r.label,
      }));

    const densityOut: Record<string, EmergenceDensityPoint> = {};
    for (const key of Object.keys(densityByDay).sort()) densityOut[key] = densityByDay[key];
    const pairsOut: Record<string, string[]> = {};
    for (const key of Object.keys(dialoguePairsByDay).sort()) {
      pairsOut[key] = [...dialoguePairsByDay[key]].sort();
    }

    return {
      world: path.basename(opts.worldDir),
      seed: opts.seed,
      days: opts.days,
      characterIds,
      ticksAdvanced,
      endTime: world.worldManager.getCurrentTime(),
      dialoguesByDay,
      dialoguePairsByDay: pairsOut,
      densityByDay: densityOut,
      diffusion,
      interviews,
      relationships,
      hearsayPenaltiesApplied,
      attackHearsayHolders,
      fetchCalls: world.getFetchCalls(),
    };
  } finally {
    world.teardown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (prevGate === undefined) delete process.env.WX_AGENT_BRAIN;
    else process.env.WX_AGENT_BRAIN = prevGate;
  }
}
