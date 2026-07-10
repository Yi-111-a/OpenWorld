import { Router } from "express";
import type { Request, Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { appContext } from "../../services/app-context.js";
import { getEmotionLabel } from "../../core/emotion-manager.js";
import { CharacterManager } from "../../core/character-manager.js";
import { resolveActionLabel } from "../../utils/action-labels.js";
import { getControlledBy, getCharacterPosition } from "../../store/character-state-store.js";
import {
  loadWorldConfig,
  normalizeCharacterProfile,
  readCharactersIndex,
  writeCharacterProfile,
} from "../../utils/config-loader.js";
import { expandCharacterBlurb } from "../../services/character-expand.js";
import { traitsFor } from "../../core/trait-library.js";
import { seedNeutralRelationships } from "../../store/relationship-store.js";
import { appendEvent } from "../../store/event-store.js";
import { generateId } from "../../utils/id-generator.js";
import {
  getSpriteJobStatus,
  hasSpriteImageKey,
  triggerSpriteGeneration,
} from "../../services/character-sprite-job.js";

const router = Router();

// POST /characters — WX-ADDCHAR-REQ-003（spec/032 §3）：运行时新增角色（玩家一句话人设 →
// 融入现有世界观/势力）。骨架：读世界观/既有势力 → LLM 或确定性草案扩写（§1）→ 确定性分配
// id + trait → CharacterManager.addProfile + 落盘 + 关系播种（§2）→ 记 character_added 事件
// → 201。精灵图生成 / 客户端 UI 是 spec/032 §4，本轮不实现（角色暂用既有"无精灵图占位"渲染）。
router.post("/", async (req: Request, res: Response) => {
  const blurb = typeof req.body?.blurb === "string" ? req.body.blurb.trim() : "";
  if (!blurb) {
    res.status(400).json({ error: "blurb is required" });
    return;
  }

  const requestedMapId =
    typeof req.body?.mapId === "string" && req.body.mapId ? req.body.mapId : null;

  try {
    const worldDir = appContext.getWorldDir();
    const metadata = loadWorldConfig().metadata ?? {};

    // existingFactionIds：metadata.factions 的 id 集合，并入既有角色实际挂着的 faction
    // （防止 metadata 缺 factions 但角色档案手写了 faction 的旧世界/fixture 场景）。
    const metadataFactionIds = Array.isArray(metadata.factions)
      ? metadata.factions.map((f) => f.id)
      : [];
    const profileFactionIds = appContext.characterManager
      .getAllProfiles()
      .map((p) => p.faction)
      .filter((f): f is string => typeof f === "string" && f.length > 0);
    const existingFactionIds = Array.from(new Set([...metadataFactionIds, ...profileFactionIds]));

    const draft = await expandCharacterBlurb({
      blurb,
      worldMetadata: {
        worldDescription: metadata.worldDescription,
        worldSocialContext: metadata.worldSocialContext,
        factions: metadata.factions,
        worldBlurb: metadata.worldBlurb,
      },
      existingFactionIds,
    });

    const id = nextCharacterId(worldDir);
    const name = deriveNameFromBlurb(blurb);
    const traits = traitsFor(draft.personality, draft.motivation, `${id}:${blurb}`);

    const rawProfile: Record<string, unknown> = {
      id,
      name,
      nickname: name,
      role: draft.role,
      startPosition: "main_area",
      appearanceHint: draft.appearance,
      coreMotivation: draft.motivation,
      // WX-ADDCHAR-REQ-001 的 draft.socialStyle 是自然语言"说话/社交风格"文本（不是
      // CharacterProfile.socialStyle 的三态分类枚举）——两者都喂 normalizeCharacterProfile：
      // 它会把这段文本同时当 speakingStyle 原文保留、并从中关键词匹配出枚举值
      // （config-loader.ts#normalizeSocialStyle），与造世界期 config-generator.mjs 写入
      // 角色档案 JSON 的既有惯例完全一致。
      socialStyle: draft.socialStyle,
      speakingStyle: draft.socialStyle,
      initialMemories: draft.initialMemories.map((content) => ({ content })),
      traits,
      tags: ["runtime_added"],
    };
    if (draft.factionId) {
      rawProfile.faction = draft.factionId;
    }

    const profile = normalizeCharacterProfile(rawProfile);
    if (!profile) {
      res.status(500).json({ error: "Failed to build character profile" });
      return;
    }

    appContext.characterManager.addProfile(profile, { mapId: requestedMapId });

    if (worldDir) {
      try {
        writeCharacterProfile(worldDir, profile);
      } catch (err) {
        // 落盘失败：已知限制（spec/032 §3）——不做完整事务回滚（过度设计，等真正需要再补），
        // 只记日志、不隐藏错误。addProfile 已成功，角色本轮会话内仍可用，只是重启后不持久。
        // eslint-disable-next-line no-console
        console.error(
          `[characters] failed to persist ${profile.id} to disk:`,
          err instanceof Error ? err.message : String(err),
        );
      }
    }

    const existingIds = appContext.characterManager
      .getAllProfiles()
      .map((p) => p.id)
      .filter((existingId) => existingId !== profile.id);
    seedNeutralRelationships(profile.id, existingIds);

    const time = appContext.worldManager.getCurrentTime();
    appendEvent({
      id: generateId(),
      gameDay: time.day,
      gameTick: time.tick,
      type: "character_added",
      actorId: profile.id,
      location: profile.startPosition,
      data: {
        characterId: profile.id,
        name: profile.name,
        factionId: profile.faction ?? null,
      },
      tags: ["character_added"],
    });

    // WX-ADDCHAR-REQ-004（spec/032 §4）—— 角色落盘/关系播种/事件之后，异步触发精灵图生成。
    // 角色创建成功与精灵图生成成功是两件独立的事：worldDir 缺失（无磁盘世界可写）或缺图像
    // API key 时都判 "skipped"，不阻塞/不影响本次 201 响应。
    const spriteJob: "triggered" | "skipped" =
      worldDir && hasSpriteImageKey() ? "triggered" : "skipped";
    if (worldDir) {
      triggerSpriteGeneration({
        worldDir,
        profile,
        worldVisualContext: metadata.worldDescription,
      });
    }

    res.status(201).json({
      id: profile.id,
      name: profile.name,
      role: profile.role,
      factionId: profile.faction ?? null,
      spriteJob,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : "Failed to add character",
    });
  }
});

/**
 * 确定性拼出下一个 `npc_<n>` id：从 `characters-index.json`（若有 worldDir）与当前内存里
 * 所有角色 id 中，取形如 `npc_<数字>` 的最大数字 + 1。两个来源都看是为了防止 index 文件
 * 落后于内存（如手写 fixture 从未生成过 index 文件）时撞车。非 `npc_<n>` 形状的既有 id
 * （如手写测试角色 "laozhang"）不参与计数，起点为 1。
 */
function nextCharacterId(worldDir: string | undefined): string {
  let maxN = 0;
  if (worldDir) {
    for (const entry of readCharactersIndex(worldDir)) {
      maxN = Math.max(maxN, extractNpcIndex(entry.id));
    }
  }
  for (const p of appContext.characterManager.getAllProfiles()) {
    maxN = Math.max(maxN, extractNpcIndex(p.id));
  }
  return `npc_${maxN + 1}`;
}

function extractNpcIndex(id: string): number {
  const m = /^npc_(\d+)$/.exec(id);
  return m ? parseInt(m[1], 10) : 0;
}

/**
 * 一句话 blurb 里没有显式给出角色姓名（CharacterDraft 只产职业/性格/外貌等人设文案，见
 * character-expand.ts），姓名由这里确定性派生：取第一个分句、截断到合理长度。是一个粗糙
 * 但确定性的启发式（不是 LLM 产出），后续阶段如需要更准的姓名抽取可以再改进，不阻塞本轮。
 */
function deriveNameFromBlurb(blurb: string): string {
  const trimmed = blurb.trim();
  const firstClause = trimmed.split(/[，。,.!！?？;；\n]/)[0] || trimmed;
  const capped = firstClause.slice(0, 16).trim();
  return capped.length > 0 ? capped : "新角色";
}

// GET /characters
router.get("/", (_req, res) => {
  const profiles = appContext.characterManager.getAllProfiles();
  const result = profiles.map((p) => {
    const s = appContext.characterManager.getState(p.id);
    const currentActionLabel = resolveActionLabel({
      actionId: s.currentAction,
      targetId: s.currentActionTarget,
      locationId: s.location,
      getWorldAction: (actionId) => appContext.worldManager.getWorldAction(actionId),
      getLocationObjects: (locationId) => appContext.worldManager.getLocationObjects(locationId),
    });
    const pos = getCharacterPosition(p.id);
    return {
      id: p.id,
      name: p.name,
      role: p.role,
      nickname: p.nickname,
      location: s.location,
      mapId: s.mapId ?? null,
      x: pos?.x ?? null,
      y: pos?.y ?? null,
      mainAreaPointId: s.mainAreaPointId,
      emotion: getEmotionLabel(s.emotionValence, s.emotionArousal),
      currentAction: s.currentAction,
      currentActionLabel,
      // WX-ACT-REQ-003 (spec/028) — display-only plan activity, independent of currentAction.
      planActivityLabel: s.planActivityLabel ?? null,
      anchor: p.anchor || null,
      controlledBy: getControlledBy(p.id),
    };
  });
  res.json(result);
});

// GET /characters/:id
router.get("/:id", (req, res) => {
  try {
    const profile = appContext.characterManager.getProfile(req.params.id);
    const state = appContext.characterManager.getState(req.params.id);
    const currentActionLabel = resolveActionLabel({
      actionId: state.currentAction,
      targetId: state.currentActionTarget,
      locationId: state.location,
      getWorldAction: (actionId) => appContext.worldManager.getWorldAction(actionId),
      getLocationObjects: (locationId) => appContext.worldManager.getLocationObjects(locationId),
    });
    res.json({
      profile,
      state: {
        ...state,
        currentActionLabel,
      },
      emotionLabel: getEmotionLabel(state.emotionValence, state.emotionArousal),
    });
  } catch {
    res.status(404).json({ error: "Character not found" });
  }
});

// GET /characters/:id/sprite-status — WX-ADDCHAR-REQ-004（spec/032 §4）：精灵图生成状态查询。
// 磁盘上的 spritesheet.png 是唯一权威真相（覆盖"服务器重启后内存 job 表清零，但生成其实早已
// 完成"的情形）；查无磁盘文件时才落回内存 job 表；两处都查无记录 → "none"；角色本身不存在 → 404。
router.get("/:id/sprite-status", (req: Request, res: Response) => {
  const charId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  try {
    appContext.characterManager.getProfile(charId);
  } catch {
    res.status(404).json({ error: "Character not found" });
    return;
  }

  const worldDir = appContext.getWorldDir();
  if (worldDir) {
    const spritePath = path.join(worldDir, "characters", charId, "spritesheet.png");
    if (fs.existsSync(spritePath)) {
      res.json({ status: "done" });
      return;
    }
  }

  res.json(getSpriteJobStatus(charId));
});

// GET /characters/:id/diary
router.get("/:id/diary", (req, res) => {
  const gameDay = req.query.day ? Number(req.query.day) : undefined;
  const entries = appContext.characterManager.getDiaryEntries(
    req.params.id,
    gameDay,
  );
  res.json(entries);
});

// PATCH /characters/:id/profile
router.patch("/:id/profile", (req: Request, res: Response) => {
  const charId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  try {
    appContext.characterManager.getProfile(charId);
  } catch {
    return res.status(404).json({ error: "Character not found" });
  }
  const patch = req.body ?? {};
  const allowed = CharacterManager.EDITABLE_FIELDS as readonly string[];
  const unknown = Object.keys(patch).filter((k) => !allowed.includes(k));
  if (unknown.length > 0) {
    return res.status(400).json({ error: `Non-editable fields: ${unknown.join(", ")}` });
  }
  const updated = appContext.characterManager.patchProfile(charId, patch);
  res.json({ ok: true, profile: updated });
});

// PATCH /characters/:id/runtime-state
router.patch("/:id/runtime-state", (req: Request, res: Response) => {
  const charId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  try {
    appContext.characterManager.getProfile(charId);
  } catch {
    return res.status(404).json({ error: "Character not found" });
  }

  const { mainAreaPointId } = req.body ?? {};
  if (mainAreaPointId !== undefined && mainAreaPointId !== null && typeof mainAreaPointId !== "string") {
    return res.status(400).json({ error: "mainAreaPointId must be a string or null" });
  }

  appContext.characterManager.updateState(charId, {
    mainAreaPointId: mainAreaPointId ?? null,
  });
  const state = appContext.characterManager.getState(charId);
  res.json({ ok: true, state });
});

// GET /characters/:id/memories — public memories (limited, excludes internal tags)
router.get("/:id/memories", (req, res) => {
  const memories = appContext.characterManager.memoryManager.getRecentMemories(
    req.params.id,
    20,
  );
  const result = memories.map((m) => ({
    content: m.content,
    gameDay: m.gameDay,
    type: m.type,
  }));
  res.json(result);
});

export default router;
