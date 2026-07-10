// server/src/services/character-sprite-job.ts
// WX-ADDCHAR-REQ-004（spec/032 §4）—— 角色创建后异步生成精灵图 + 状态查询。
//
// 背景（不要重新排查）：generators/worldgen/create-grid-world.mjs 已有对
// generators/character/src/generate-world-npc.mjs 的子进程调用范式——
// buildSpriteArgsForCharacter(profile, {worldDir, worldVisualContext, provider})（纯函数，
// 拼 CLI 参数）+ generateAllCharacterSprites(...)（对每个角色 spawnSync 调用该脚本）。
// 本文件在 server 侧镜像同一套"拼参数 + 子进程调用"范式（不跨包直接 import generators/*.mjs，
// 与 character-expand.ts 不跨包引入 orchestrator 依赖的既有纪律一致），但用 spawn（非
// spawnSync）——精灵生成是异步、可能耗时的图像 API 调用，不能阻塞 HTTP 响应/事件循环。
//
// 真实图像生成走 APIMART_API_KEY（--provider apimart，默认）或 IMAGE_GEN_API_KEY
// （--provider ark）；两者皆缺时 generate-world-npc.mjs 本身会 throw（无离线兜底——图像生成
// 没有"确定性兜底图"这回事，本文件据此在缺 key 时直接判 failed，不 spawn）。

import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CharacterProfile } from "../types/character.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// server/src/services -> WorldX 仓库根目录是 3 层之上。
const REPO_ROOT = path.resolve(__dirname, "../../..");
const SPRITE_SCRIPT_PATH = path.join(
  REPO_ROOT,
  "generators",
  "character",
  "src",
  "generate-world-npc.mjs",
);

export interface SpriteJobStatus {
  status: "none" | "generating" | "done" | "failed";
  error?: string;
}

/**
 * spawn() 返回值的最小结构化子集——测试注入的假 spawnFn 只需满足这个形状（EventEmitter 风格的
 * `.on('exit', cb)` + 可选 `.stderr.on('data', cb)`），不需要伪造完整 ChildProcess。真实的
 * node:child_process spawn() 返回值天然满足这个更窄的接口（结构化类型兼容）。
 */
export interface SpawnedProcessLike {
  stderr?: {
    on(event: "data", listener: (chunk: Buffer | string) => void): unknown;
  } | null;
  on(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
}

export type SpriteSpawnFn = (command: string, args: string[]) => SpawnedProcessLike;

// 内存态、瞬态、不落盘（spec/032 §4 背景）：服务器重启后清零，重启后未完成的 job 不做恢复，
// 权威真相是磁盘上的 spritesheet.png 文件本身（由调用方 / 路由层检查）。
const jobs = new Map<string, SpriteJobStatus>();

/** 纯函数：是否配置了图像生成 API key（APIMART_API_KEY 或 IMAGE_GEN_API_KEY），无副作用。 */
export function hasSpriteImageKey(): boolean {
  return Boolean(process.env.APIMART_API_KEY || process.env.IMAGE_GEN_API_KEY);
}

/** 供路由层读取内存 job 表；查无记录返回 `{status:"none"}`（不是"未初始化"错误）。 */
export function getSpriteJobStatus(characterId: string): SpriteJobStatus {
  return jobs.get(characterId) ?? { status: "none" };
}

/** 供测试在同一进程内多个用例之间重置内存态（内存 Map 在 vitest 同文件多 it 之间会保留）。 */
export function __resetSpriteJobsForTests(): void {
  jobs.clear();
}

export interface TriggerSpriteGenerationParams {
  worldDir: string;
  profile: CharacterProfile;
  worldVisualContext?: string;
  provider?: "apimart" | "ark";
  /** 测试注入点——镜像仓库内 sharp 依赖注入模式。缺省时用真实 node:child_process spawn。 */
  spawnFn?: SpriteSpawnFn;
}

/**
 * 触发一次异步精灵图生成 job。无图像 key 时直接同步判 failed、不 spawn 子进程；否则用
 * spawn（非 spawnSync）异步调起 generate-world-npc.mjs，通过 exit 事件更新内存态。
 */
export function triggerSpriteGeneration(params: TriggerSpriteGenerationParams): void {
  const { worldDir, profile, worldVisualContext, provider = "apimart", spawnFn } = params;

  if (!hasSpriteImageKey()) {
    jobs.set(profile.id, { status: "failed", error: "缺少图像 API key" });
    return;
  }

  jobs.set(profile.id, { status: "generating" });

  const args = buildSpriteArgsForCharacter(profile, { worldDir, worldVisualContext, provider });
  const argv = spriteArgsToArgv(args);
  const run: SpriteSpawnFn = spawnFn ?? ((command, cmdArgs) => spawn(command, cmdArgs));

  let child: SpawnedProcessLike;
  try {
    child = run(process.execPath, [SPRITE_SCRIPT_PATH, ...argv]);
  } catch (err) {
    jobs.set(profile.id, {
      status: "failed",
      error: err instanceof Error ? err.message : "启动精灵生成子进程失败",
    });
    return;
  }

  let stderrTail = "";
  child.stderr?.on("data", (chunk) => {
    stderrTail += chunk.toString();
    if (stderrTail.length > 2000) {
      stderrTail = stderrTail.slice(-2000);
    }
  });

  child.on("exit", (code) => {
    if (code === 0) {
      jobs.set(profile.id, { status: "done" });
    } else {
      jobs.set(profile.id, {
        status: "failed",
        error: stderrTail.trim() || `精灵生成子进程退出码 ${code ?? "unknown"}`,
      });
    }
  });
}

interface SpriteCliArgs {
  id: string;
  name: string;
  role: string;
  desc: string;
  worldVisualContext: string;
  worldDir: string;
  provider: "apimart" | "ark";
}

/**
 * 纯函数：从 CharacterProfile 拼出 generate-world-npc.mjs 的 CLI 参数对象。镜像
 * generators/worldgen/create-grid-world.mjs 的同名函数（server 侧独立实现，不跨包 import）。
 */
function buildSpriteArgsForCharacter(
  profile: CharacterProfile,
  opts: { worldDir: string; worldVisualContext?: string; provider: "apimart" | "ark" },
): SpriteCliArgs {
  const desc =
    profile.appearanceHint && profile.appearanceHint.trim().length > 0
      ? profile.appearanceHint
      : `${profile.role || "居民"}，${profile.coreMotivation || ""}`.trim();
  return {
    id: profile.id,
    name: profile.name || profile.id,
    role: profile.role || "居民",
    desc,
    worldVisualContext: opts.worldVisualContext || "",
    worldDir: opts.worldDir,
    provider: opts.provider,
  };
}

function spriteArgsToArgv(args: SpriteCliArgs): string[] {
  return [
    "--id",
    args.id,
    "--name",
    args.name,
    "--role",
    args.role,
    "--desc",
    args.desc,
    "--world-visual-context",
    args.worldVisualContext,
    "--world-dir",
    args.worldDir,
    "--provider",
    args.provider,
  ];
}
