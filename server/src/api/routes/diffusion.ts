// server/src/api/routes/diffusion.ts
// WX-GOSSIP-REQ-005 — 扩散度量只读端点：GET /api/diffusion/:tag
//   → { tag, knownBy: [{characterId, generation, via, atTick}], curve: [{day, knownCount}] }
//
// 只读：从记忆库推导，不写任何状态、不调 LLM、不联网。
// **本文件不注册进 server/src/index.ts**（该文件禁止改动，注册留待汇报后由允许改动的代理接线）。
//
// 设计为「纯函数 + 路由工厂」（镜像 diary.ts / diary-compose.ts 的拆分手法）：
// `deriveDiffusion` 不依赖任何 store/appContext，只吃已查询好的 MemoryEntry 数组，
// 便于离线单测注入 fixtures 做逐字段确定性断言；`createDiffusionRouter` 负责真实接线
// （默认导出：读 memory-store.getMemoriesByTag）。

import { Router } from "express";
import type { Request, Response } from "express";
import * as memoryStore from "../../store/memory-store.js";

// —— 输入形状（结构兼容 MemoryEntry，但不 import 具体类型以保持纯函数层解耦）——

export interface DiffusionMemoryInput {
  characterId: string;
  type: string;
  gameDay: number;
  gameTick: number;
  viaCharacterId?: string;
  generation?: number;
}

export interface DiffusionKnownByEntry {
  characterId: string;
  generation: number;
  via: string | null;
  atTick: number;
}

export interface DiffusionCurvePoint {
  day: number;
  knownCount: number;
}

export interface DiffusionResult {
  tag: string;
  knownBy: DiffusionKnownByEntry[];
  curve: DiffusionCurvePoint[];
}

/** 绝对 tick（用于 knownBy 排序与 atTick 输出）：day 越大权重越高，同 day 按 tick。 */
function absoluteOrderKey(m: DiffusionMemoryInput): number {
  return m.gameDay * 100000 + m.gameTick;
}

/**
 * 纯函数：给定某 tag 下的全部记忆（已按调用方筛选出 tags 精确含 tag 的记忆），推导
 * 扩散度量结果。每个角色只取其最早一条记忆代表"知晓时刻"；generation 缺失时按角色
 * 是否为 hearsay 类型区分：非 hearsay（亲历）→ 0，hearsay 缺 generation（旧数据）→ 1
 * （保守值，不输出 undefined/null）。curve 按 gameDay 升序累计知晓人数，单调不减。
 */
export function deriveDiffusion(
  tag: string,
  memories: (DiffusionMemoryInput & { id: string })[],
): DiffusionResult {
  // 每角色只保留最早一条（已假定输入按 day/tick 升序；这里再显式排序确保健壮）。
  const sorted = [...memories].sort((a, b) => {
    const byTime = absoluteOrderKey(a) - absoluteOrderKey(b);
    if (byTime !== 0) return byTime;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const earliestByCharacter = new Map<string, DiffusionMemoryInput & { id: string }>();
  for (const m of sorted) {
    if (!earliestByCharacter.has(m.characterId)) {
      earliestByCharacter.set(m.characterId, m);
    }
  }

  const knownBy: DiffusionKnownByEntry[] = Array.from(earliestByCharacter.values())
    .map((m) => {
      const generation =
        m.generation !== undefined
          ? m.generation
          : m.type === "hearsay"
            ? 1 // 旧数据兜底：hearsay 但无 generation 字段 → 保守视为一手转述。
            : 0; // 非 hearsay（亲历）→ 代际 0。
      return {
        characterId: m.characterId,
        generation,
        via: m.viaCharacterId ?? null,
        atTick: absoluteOrderKey(m),
      };
    })
    .sort((a, b) => (a.characterId < b.characterId ? -1 : a.characterId > b.characterId ? 1 : 0));

  // curve：按 gameDay 分桶的累计知晓人数（每天末尾快照）。
  const knowledgeEvents = Array.from(earliestByCharacter.values())
    .map((m) => m.gameDay)
    .sort((a, b) => a - b);

  const curve: DiffusionCurvePoint[] = [];
  if (knowledgeEvents.length > 0) {
    const days = Array.from(new Set(knowledgeEvents)).sort((a, b) => a - b);
    let cumulative = 0;
    let eventIdx = 0;
    for (const day of days) {
      while (eventIdx < knowledgeEvents.length && knowledgeEvents[eventIdx] <= day) {
        cumulative++;
        eventIdx++;
      }
      curve.push({ day, knownCount: cumulative });
    }
  }

  return { tag, knownBy, curve };
}

export interface DiffusionRouterDeps {
  /** 返回 tags 精确含 tag 的全部记忆（跨所有角色）。 */
  getMemoriesByTag(tag: string): (DiffusionMemoryInput & { id: string })[];
}

/** 路由工厂：注入依赖，便于离线单测不经真实 DB/appContext 验证 HTTP 层契约。 */
export function createDiffusionRouter(deps: DiffusionRouterDeps) {
  const router = Router();

  router.get("/:tag", (req: Request, res: Response) => {
    const tag = String(req.params.tag ?? "").trim();
    if (tag.length === 0) {
      return res.status(400).json({ error: "tag is required" });
    }

    const memories = deps.getMemoriesByTag(tag);
    const result = deriveDiffusion(tag, memories);
    res.json(result);
  });

  return router;
}

/** 真实接线：读 memory-store（跨全部角色）。默认导出，供未来接入 index.ts 时直接使用。 */
const router = createDiffusionRouter({
  getMemoriesByTag: (tag: string) => memoryStore.getMemoriesByTag(tag),
});

export default router;
