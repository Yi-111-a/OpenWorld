import { Router } from "express";
import type { Request, Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { appContext } from "../../services/app-context.js";
import * as eventStore from "../../store/event-store.js";
import { generateId } from "../../utils/id-generator.js";
import {
  loadBrainRouting,
  normalizeRoutingConfig,
  brainRoutingConfigPath,
} from "../../llm/brain-routing.js";
import type { BrainRoutingConfig, BrainTierSpec } from "../../types/brain-routing.js";
import type { SimulationEvent, MemoryType } from "../../types/index.js";

const router = Router();

/**
 * POST /api/god/broadcast
 * body: { content: string, scope?: "global" | "location:<id>", tone?: string, tags?: string[] }
 *
 * 向整个世界（或指定地点）注入一条 event_triggered，让所有感知范围内的角色下一次
 * decision / dialogue 都能看到"[广播] <content>"。可选：向每个在范围内的角色补写一条
 * 低重要性 observation 记忆，方便日后回忆。
 */
router.post("/broadcast", (req: Request, res: Response) => {
  const { content, scope, tone, tags, writeMemory } = req.body ?? {};

  if (typeof content !== "string" || content.trim().length === 0) {
    return res.status(400).json({ error: "content is required" });
  }

  const trimmed = content.trim();
  const rawScope = typeof scope === "string" && scope.trim().length > 0 ? scope.trim() : "global";
  const location = rawScope === "global" ? "global" : rawScope.startsWith("location:")
    ? rawScope.slice("location:".length)
    : rawScope;

  const gameTime = appContext.worldManager.getCurrentTime();

  const event: SimulationEvent = {
    id: generateId(),
    gameDay: gameTime.day,
    gameTick: gameTime.tick,
    type: "event_triggered",
    location,
    data: {
      description: trimmed,
      source: "god",
      tone: typeof tone === "string" ? tone : undefined,
    },
    tags: Array.isArray(tags) ? ["god", "broadcast", ...tags.filter((t: unknown): t is string => typeof t === "string")] : ["god", "broadcast"],
  };

  eventStore.appendEvent(event);
  appContext.eventBus.emit("tick_events", { gameTime, events: [event] });

  let memoryCount = 0;
  if (writeMemory !== false) {
    const profiles = appContext.characterManager.getAllProfiles();
    for (const p of profiles) {
      if (location !== "global") {
        const s = appContext.characterManager.getState(p.id);
        if (s.location !== location) continue;
      }
      appContext.characterManager.memoryManager.addMemory({
        characterId: p.id,
        type: "observation",
        content: `[广播] ${trimmed}`,
        gameTime,
        importance: 5,
        emotionalValence: 0,
        emotionalIntensity: 2,
        tags: ["god", "broadcast"],
      });
      memoryCount += 1;
    }
  }

  res.json({
    ok: true,
    event,
    memoryWrittenTo: memoryCount,
  });
});

/**
 * POST /api/god/whisper
 * body: { characterId: string, content: string, importance?: number, type?: MemoryType, tags?: string[] }
 *
 * 向指定角色耳语 / 托梦，新增一条记忆。默认 type="observation"，importance=8。
 */
router.post("/whisper", (req: Request, res: Response) => {
  const { characterId, content, importance, type, tags, emotionalValence, emotionalIntensity } =
    req.body ?? {};

  if (typeof characterId !== "string" || characterId.trim().length === 0) {
    return res.status(400).json({ error: "characterId is required" });
  }
  if (typeof content !== "string" || content.trim().length === 0) {
    return res.status(400).json({ error: "content is required" });
  }

  try {
    appContext.characterManager.getProfile(characterId);
  } catch {
    return res.status(404).json({ error: "character not found" });
  }

  const gameTime = appContext.worldManager.getCurrentTime();
  const memoryType: MemoryType =
    type === "dream" || type === "reflection" || type === "experience" || type === "observation"
      ? type
      : "observation";
  const safeImportance =
    typeof importance === "number" && importance >= 1 && importance <= 10
      ? Math.round(importance)
      : 8;

  const memory = appContext.characterManager.memoryManager.addMemory({
    characterId,
    type: memoryType,
    content: content.trim(),
    gameTime,
    importance: safeImportance,
    emotionalValence: typeof emotionalValence === "number" ? emotionalValence : 0,
    emotionalIntensity: typeof emotionalIntensity === "number" ? emotionalIntensity : 4,
    tags: Array.isArray(tags)
      ? ["god", "whisper", ...tags.filter((t: unknown): t is string => typeof t === "string")]
      : ["god", "whisper"],
  });

  res.json({ ok: true, memory });
});

/**
 * GET /api/god/brain-routing
 * 返回当前世界的大脑路由配置（脱敏：绝不回显任何 key/env 值，只回显 keyEnv 名字）。
 * 缺文件 → 返回 deterministic 默认配置（fromFile=false）。
 */
router.get("/brain-routing", (_req: Request, res: Response) => {
  const worldDir = appContext.getWorldDir();
  const config = loadBrainRouting(worldDir);
  res.json({ ok: true, config: sanitizeRoutingForResponse(config) });
});

/**
 * POST /api/god/brain-routing
 * body: BrainRoutingConfig（tiers/taskOverrides/npcOverrides/budget/fallbackChain）
 * 校验 schema → 写回 <worldDir>/config/brain-routing.json → 下次路由生效。
 * 非法 body → 400，且不改动配置文件。key 只经 keyEnv 引用；明文 apiKey 会被剥离。
 */
router.post("/brain-routing", (req: Request, res: Response) => {
  const worldDir = appContext.getWorldDir();
  if (!worldDir) {
    return res.status(400).json({ error: "no active world" });
  }

  const body = req.body ?? {};
  // 用与加载同一套归一化逻辑做「schema 校验」：非法（无任何合法 tier）→ fromFile=false。
  const normalized = normalizeRoutingConfig(body);
  if (!normalized.fromFile || Object.keys(normalized.tiers).length === 0) {
    return res.status(400).json({
      error: "invalid brain-routing config: at least one valid tier is required",
    });
  }

  try {
    const filePath = brainRoutingConfigPath(worldDir);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    // 写回的是归一化 + 剥离明文 key 后的配置（只留 keyEnv 引用）。
    fs.writeFileSync(filePath, JSON.stringify(toPersistedConfig(normalized), null, 2), "utf-8");
  } catch (err) {
    return res.status(500).json({
      error: `failed to write brain-routing config: ${err instanceof Error ? err.message : String(err)}`,
    });
  }

  return res.json({ ok: true, config: sanitizeRoutingForResponse(normalized) });
});

/** 落盘用：去掉运行期标志 fromFile，只保留可持久化字段（tiers 已在归一化时剥离明文 key）。 */
function toPersistedConfig(config: BrainRoutingConfig): Omit<BrainRoutingConfig, "fromFile"> {
  const { fromFile: _fromFile, ...persisted } = config;
  return persisted;
}

/** 脱敏：确保响应体里绝不出现任何 key 明文（只保留 keyEnv 名字与非敏感字段）。 */
function sanitizeRoutingForResponse(config: BrainRoutingConfig): Omit<BrainRoutingConfig, "fromFile"> & { fromFile: boolean } {
  const tiers: Record<string, BrainTierSpec> = {};
  for (const [name, spec] of Object.entries(config.tiers)) {
    tiers[name] = {
      provider: spec.provider,
      ...(spec.model ? { model: spec.model } : {}),
      ...(spec.baseUrl ? { baseUrl: spec.baseUrl } : {}),
      ...(spec.keyEnv ? { keyEnv: spec.keyEnv } : {}),
      // 注意：绝不解析 process.env[keyEnv]，也不含任何 apiKey 明文。
    };
  }
  return {
    tiers,
    taskOverrides: config.taskOverrides,
    npcOverrides: config.npcOverrides,
    budget: config.budget,
    fallbackChain: config.fallbackChain,
    fromFile: config.fromFile,
  };
}

export default router;
