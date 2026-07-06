// test/helpers/world-harness.ts
// Phase 0 离线全引擎引导器。供 WX-HARNESS-TEST-003 / -004 / WX-SEC-TEST-001 复用。
//
// 关键点：
//  - server 的 config-loader 在模块顶层用 process.cwd() 计算 CONFIGS_DIR（找 prompts）。
//    因此必须在「首次 import server 模块之前」chdir 到 server 目录 —— 用动态 import 实现。
//  - 确定性：stub 全局 Date.now（常量）与 Math.random（按 seed 复位的 PRNG）。
//    事件 id 由 nanoid（crypto）生成，无法播种，故对比时剔除 id。
//  - 离线：设 WX_OFFLINE=1 并把 global.fetch 替换为「一旦被调用即抛错」的计数桩，
//    用于断言离线路径零网络请求。

import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HELPER_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HELPER_DIR, "..", "..");
const SERVER_DIR = path.join(REPO_ROOT, "server");
export const DEFAULT_WORLD_DIR = path.join(REPO_ROOT, "test", "fixtures", "baseline-world");

const FIXED_NOW = 1_700_000_000_000;

export interface NormalizedEvent {
  type: string;
  actorId: string | null;
  targetId: string | null;
  location: string | null;
  gameDay: number;
  gameTick: number;
  data: unknown;
}

export interface CharSnapshot {
  location: string;
  mainAreaPointId: string | null;
  currentAction: string | null;
}

export interface HarnessRun {
  events: NormalizedEvent[];
  characters: Record<string, CharSnapshot>;
  fetchCalls: number;
}

export interface OfflineWorld {
  worldManager: any;
  characterManager: any;
  llmClient: any;
  promptBuilder: any;
  engine: any;
  modules: {
    actionExecutor: any;
    db: any;
    charStore: any;
    controlManager: any;
    eventStore: any;
    playerDialogueRunner: any;
    playerDialogueSessions: any;
  };
  dialogueGenerator: any;
  getFetchCalls: () => number;
  teardown: () => void;
}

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

export function normalizeEvent(e: any): NormalizedEvent {
  return {
    type: e.type,
    actorId: e.actorId ?? null,
    targetId: e.targetId ?? null,
    location: e.location ?? null,
    gameDay: e.gameDay,
    gameTick: e.gameTick,
    data: stripIds(e.data),
  };
}

// 递归剔除 data 内可能出现的随机 id 字段（保持逐字段确定性比较）。
function stripIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripIds);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === "id" || k === "conversationId") continue;
      out[k] = stripIds(v);
    }
    return out;
  }
  return value;
}

/**
 * 离线确定性地引导一个世界（不跑 tick）。返回已 wire 好的 managers/engine 与 teardown。
 * 调用方必须在用完后调用 teardown() 还原全局（cwd/Date.now/Math.random/fetch）并关闭 DB。
 */
export async function bootstrapOfflineWorld(opts?: {
  worldDir?: string;
  seed?: number;
  /**
   * WX-EXP-REQ-001（活小镇第三步实验 harness）：跨游戏日推进会触发日终快照
   * （snapshot-store 按 DB 文件复制实现），`:memory:` 库无法被复制。多游戏日实验
   * 须传一个临时目录里的 DB 文件路径；缺省仍为 ":memory:"（既有测试零变化）。
   */
  dbPath?: string;
  /**
   * WX-EXP-REQ-001：把 crypto.getRandomValues 也替换为按 seed 复位的 PRNG，使 nanoid
   * 生成的事件/记忆 id 逐 run 一致。确定性八卦兜底在 importance 并列时按记忆 id 字典序
   * 打破平局（gossip.ts pickGossipCandidate），不播种 id 时同一实验两跑可能选中不同记忆、
   * 传播结果发散。缺省 false（既有测试零变化）。teardown 恢复原实现。
   */
  seedIds?: boolean;
}): Promise<OfflineWorld> {
  const worldDir = opts?.worldDir ?? DEFAULT_WORLD_DIR;
  const seed = opts?.seed ?? 12345;

  const prevCwd = process.cwd();
  const prevOffline = process.env.WX_OFFLINE;
  const prevFetch = globalThis.fetch;
  const prevDateNow = Date.now;
  const prevRandom = Math.random;

  let fetchCalls = 0;
  process.env.WX_OFFLINE = "1";
  globalThis.fetch = (async (..._args: unknown[]) => {
    fetchCalls++;
    throw new Error("offline harness: network fetch is forbidden");
  }) as unknown as typeof fetch;
  Date.now = () => FIXED_NOW;
  const rng = mulberry32(seed);
  Math.random = () => rng();

  // WX-EXP-REQ-001：可选播种 crypto.getRandomValues（nanoid 的熵源），使 id 逐 run 一致。
  const cryptoObj = globalThis.crypto as unknown as {
    getRandomValues: <T extends ArrayBufferView>(arr: T) => T;
  };
  const prevGetRandomValues = cryptoObj.getRandomValues;
  if (opts?.seedIds) {
    const idRng = mulberry32((seed ^ 0x5f356495) >>> 0);
    cryptoObj.getRandomValues = (<T extends ArrayBufferView>(arr: T): T => {
      const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(idRng() * 256);
      return arr;
    }) as typeof cryptoObj.getRandomValues;
  }

  // 必须先 chdir，再动态 import server 模块（让 CONFIGS_DIR 指向 server/configs）。
  process.chdir(SERVER_DIR);

  const restore = () => {
    process.chdir(prevCwd);
    globalThis.fetch = prevFetch;
    Date.now = prevDateNow;
    Math.random = prevRandom;
    cryptoObj.getRandomValues = prevGetRandomValues;
    if (prevOffline === undefined) delete process.env.WX_OFFLINE;
    else process.env.WX_OFFLINE = prevOffline;
  };

  try {
    const imp = (rel: string) =>
      import(pathToFileURL(path.join(SERVER_DIR, "src", rel)).href);

    const db = await imp("store/db.ts");
    const configLoader = await imp("utils/config-loader.ts");
    const actionExecutor = await imp("simulation/action-executor.ts");
    const charStore = await imp("store/character-state-store.ts");
    const controlManager = await imp("core/control-manager.ts");
    const { WorldManager } = await imp("core/world-manager.ts");
    const { CharacterManager } = await imp("core/character-manager.ts");
    const { LLMClient } = await imp("llm/llm-client.ts");
    const { PromptBuilder } = await imp("llm/prompt-builder.ts");
    const { SimulationEngine } = await imp("simulation/simulation-engine.ts");
    const { DialogueGenerator } = await imp("simulation/dialogue-generator.ts");
    const eventStore = await imp("store/event-store.ts");
    const playerDialogueRunner = await imp("api/player-dialogue-runner.ts");
    const playerDialogueSessions = await imp("services/player-dialogue-sessions.ts");

    try {
      db.closeDb();
    } catch {
      // 尚未初始化，忽略。
    }
    db.initDatabase(opts?.dbPath ?? ":memory:");
    configLoader.reloadConfigs();

    // WX-EXP-REQ-001：同进程内多次 bootstrap（实验两跑对比）时，复位各模块级
    // 「已检测列/已注册」缓存，避免上一个 DB 的检测结果泄漏到新 DB
    // （如 vendor_stock.seed_qty 的 ALTER TABLE 只在首次 ensure 时执行）。
    const economyStore = await imp("store/economy-store.ts");
    const questStore = await imp("store/quest-store.ts");
    const planningStep = await imp("agent-brain/planning-step.ts");
    const relationshipListener = await imp("simulation/relationship-listener.ts");
    economyStore.__resetSeedQtyCacheForTests();
    charStore.__resetControlColumnCacheForTests();
    questStore.__resetAcceptedColumnCacheForTests();
    questStore.__resetAvailabilityColumnCacheForTests();
    questStore.__resetPrerequisiteColumnCacheForTests();
    planningStep.__resetPlanningCacheForTests();
    relationshipListener.__resetListenerRegistrationForTests();

    const worldManager = new WorldManager();
    worldManager.initialize(worldDir);

    const characterManager = new CharacterManager(worldManager);
    characterManager.initialize();

    const llmClient = new LLMClient();
    characterManager.memoryManager.setLLMClient(llmClient);

    const promptBuilder = new PromptBuilder();
    promptBuilder.initialize();
    promptBuilder.setContentLanguage(worldManager.getContentLanguage());

    const engine = new SimulationEngine(
      worldManager,
      characterManager,
      llmClient,
      promptBuilder,
    );

    const dialogueGenerator = new DialogueGenerator(
      llmClient,
      promptBuilder,
      characterManager,
      worldManager,
    );

    return {
      worldManager,
      characterManager,
      llmClient,
      promptBuilder,
      engine,
      dialogueGenerator,
      modules: { actionExecutor, db, charStore, controlManager, eventStore, playerDialogueRunner, playerDialogueSessions },
      getFetchCalls: () => fetchCalls,
      teardown: () => {
        try {
          db.closeDb();
        } catch {
          // 已关闭，忽略。
        }
        restore();
      },
    };
  } catch (err) {
    restore();
    throw err;
  }
}

/**
 * 离线确定性地引导一个世界并跑 N 个 tick，返回归一化事件序列、角色快照与 fetch 调用数。
 * 同一 worldDir + 同一 seed + 同样 ticks → 逐字段一致。
 */
export async function runOfflineSimulation(opts: {
  ticks: number;
  worldDir?: string;
  seed?: number;
}): Promise<HarnessRun> {
  const world = await bootstrapOfflineWorld(opts);
  try {
    const events: NormalizedEvent[] = [];
    for (let i = 0; i < opts.ticks; i++) {
      const tickEvents = await world.engine.simulateTick();
      for (const e of tickEvents) events.push(normalizeEvent(e));
    }

    const characters: Record<string, CharSnapshot> = {};
    for (const profile of world.characterManager.getAllProfiles()) {
      const s = world.characterManager.getState(profile.id);
      characters[profile.id] = {
        location: s.location,
        mainAreaPointId: s.mainAreaPointId ?? null,
        currentAction: s.currentAction ?? null,
      };
    }

    return { events, characters, fetchCalls: world.getFetchCalls() };
  } finally {
    world.teardown();
  }
}
