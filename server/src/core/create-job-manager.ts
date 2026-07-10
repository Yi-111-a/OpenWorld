import { EventEmitter } from "node:events";
import { spawn, ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// `server/src/core` is 3 levels below WorldX root.
const WORLDSPARK_ROOT = path.resolve(__dirname, "../../..");
// 链路 C（spec/033、WX-CREATE-REQ-001）：一句话创建世界改接 generators/worldgen/create-grid-world.mjs，
// 不再 spawn upstream 的 orchestrator/src/index.mjs（该路径在当前环境下必现两个真实故障，
// 详见 spec/033 背景小节：角色精灵 Image Edit API 不受支持、Vision 审查网络不可达）。
export const CREATE_GRID_WORLD_ENTRY = path.join(WORLDSPARK_ROOT, "generators/worldgen/create-grid-world.mjs");
const GENERATED_WORLDS_DIR = path.join(WORLDSPARK_ROOT, "output/worlds");
const JOB_LOG_DIRNAME = "logs";
const JOB_LOG_FILENAME = "generation.log";

const HARD_TIMEOUT_MS = parseInt(process.env.CREATE_JOB_HARD_TIMEOUT_MS || `${30 * 60 * 1000}`, 10);
const MAX_EVENT_BUFFER = 500;
const MAX_LOG_BUFFER = 2000;

// create-grid-world.mjs 走 5 个整数步骤 (1/5)~(5/5)（外加一个 4.5/5 叙事子步骤），比原 orchestrator
// 的 4 阶段多一步（角色精灵生成现在排在组装/叙事之后，独立成第 5 步）。客户端 `/create` 页面的步进条
// 只有 4 张阶段卡片（`phase1Title`..`phase4Title`），不新增第 5 张卡片（spec/033 §2）——但阶段 5
// 仍然作为一个真实的 `phase` 事件发出，客户端 `currentPhase > p.phase` 的比较是 `>` 而非 `===`，
// phase=5 时全部 4 张卡片自然渲染为 done，无需改客户端代码。
type PhaseId = 1 | 2 | 3 | 4 | 5;

export type JobEvent =
  | { kind: "job_started"; at: number; jobId: string; prompt: string; sizeK: 1 | 2 | 4 }
  | { kind: "phase"; at: number; phase: PhaseId; label: string }
  | { kind: "step"; at: number; phase: PhaseId; step: string; label: string }
  | { kind: "info"; at: number; label: string }
  | { kind: "world_id"; at: number; worldId: string }
  | { kind: "log"; at: number; stream: "stdout" | "stderr"; line: string }
  | { kind: "job_done"; at: number; worldId: string; worldName?: string }
  | { kind: "job_error"; at: number; message: string; tail: string[] };

export interface JobSnapshot {
  jobId: string;
  status: "running" | "done" | "error";
  prompt: string;
  sizeK: 1 | 2 | 4;
  phase: PhaseId | null;
  step: string | null;
  startedAt: number;
  finishedAt: number | null;
  worldId: string | null;
  worldName: string | null;
  error: string | null;
}

interface ActiveJob {
  jobId: string;
  prompt: string;
  sizeK: 1 | 2 | 4;
  child: ChildProcess;
  startedAt: number;
  finishedAt: number | null;
  status: "running" | "done" | "error";
  phase: PhaseId | null;
  step: string | null;
  worldId: string | null;
  worldName: string | null;
  error: string | null;
  events: JobEvent[];
  logTail: string[];
  /**
   * 完整格式化日志行（含时间戳/stream），只在 job 结束（finishSuccess/finishError）时一次性落盘
   * （见 flushPersistedLog）——不能像旧代码那样在运行过程中逐行 append，因为 create-grid-world.mjs
   * 的组装步骤（build-world.mjs Step 4）会 `rmSync` 整个 worldDir 再重建，运行中途写的文件会被
   * 连同目录一起清空，导致 `logs/generation.log` 在任务结束时完全不存在（已通过真实创建世界请求
   * 复现确认，见 spec/033 变更记录）。
   */
  persistLines: string[];
  hardTimeoutHandle: NodeJS.Timeout | null;
}

/**
 * 纯函数：`sizeK`（客户端"世界规模"选择器的值）→ 链路 C 的网格 cols/rows（WX-CREATE-REQ-001）。
 * 1 → 1×1（单场景，最快），2 → 2×2（默认，小镇规模），4 → 3×3（大世界）。
 */
export function gridSizeForSizeK(sizeK: 1 | 2 | 4): { cols: number; rows: number } {
  switch (sizeK) {
    case 1:
      return { cols: 1, rows: 1 };
    case 2:
      return { cols: 2, rows: 2 };
    case 4:
      return { cols: 3, rows: 3 };
  }
}

/**
 * 纯函数：拼出 spawn create-grid-world.mjs 所需的完整 argv（脚本路径 + 位置参数 + flags）。
 * `extraArgs` 仅供测试注入（例如 `["--fake"]`），生产路径（HTTP `/api/worlds/create`）永不传入
 * 该字段（WX-CREATE-REQ-003）。
 */
export function buildSpawnArgs(params: {
  prompt: string;
  cols: number;
  rows: number;
  worldId: string;
  extraArgs?: string[];
}): string[] {
  const argv = [
    CREATE_GRID_WORLD_ENTRY,
    params.prompt,
    String(params.cols),
    String(params.rows),
    `--world-id=${params.worldId}`,
    "--sprite-provider=apimart",
  ];
  if (params.extraArgs && params.extraArgs.length > 0) {
    argv.push(...params.extraArgs);
  }
  return argv;
}

/**
 * `worldId` 由服务端自己主动生成（不再从子进程 stdout 反解 `World ID: world_xxx`——链路 C 的日志
 * 里根本不再打印这一行）。镜像旧代码匹配的 `world_[^\s]+` 命名习惯，追加短随机后缀避免同毫秒内
 * 连续创建世界时撞名（纯函数默认参数便于测试传入固定 `now`/`rand`）。
 */
export function generateWorldId(now: number = Date.now(), rand: string = Math.random().toString(36).slice(2, 8)): string {
  const cleaned = new Date(now).toISOString().replace(/[^0-9]/g, "");
  return `world_${cleaned}_${rand}`;
}

export type ParsedLogSignal =
  | { kind: "phase"; phase: PhaseId; label: string }
  | { kind: "step"; phase: PhaseId; step: string; label: string }
  | null;

/**
 * 纯函数：解析 create-grid-world.mjs 单行 stdout/stderr，产出结构化信号（WX-CREATE-REQ-002）。
 * `previousPhase` 用作角色精灵子进度行（不带自己的阶段标记）的阶段回退值。
 * 不匹配任何已知格式时返回 null（调用方按普通日志行处理，仍会被记为 `log` 事件，不丢失信息）。
 */
export function parseCreateGridWorldLogLine(line: string, previousPhase: PhaseId | null): ParsedLogSignal {
  // "(N/5) 标签…"：N 为 1~5 或 "4.5"。4.5（叙事层）不是独立 phase，折叠成 phase 4 下的一个
  // step 事件——客户端 4 阶段步进条不用为它新增卡片。
  const phaseMatch = line.match(/\[create-grid-world\]\s+\((\d+(?:\.5)?)\/5\)\s+(.+)/);
  if (phaseMatch) {
    const raw = parseFloat(phaseMatch[1]);
    const label = phaseMatch[2].trim();
    if (raw === 4.5) {
      return { kind: "step", phase: 4, step: "narrative", label };
    }
    // 其余取值恒为 1/2/3/4/5（脚本自身写死的 (N/5) 序号），可安全窄化为 PhaseId。
    return { kind: "phase", phase: raw as PhaseId, label };
  }

  // "生成角色精灵 <id>（<name>）…"：角色精灵生成阶段（phase 5）内的逐角色子进度。
  const spriteMatch = line.match(/\[create-grid-world\]\s+生成角色精灵\s+(\S+)（(.+?)）…/);
  if (spriteMatch) {
    const [, id, name] = spriteMatch;
    const phase = (previousPhase ?? 5) as PhaseId;
    return { kind: "step", phase, step: `sprite:${id}`, label: name };
  }

  return null;
}

/**
 * 从磁盘读取 `output/worlds/<worldId>/config/world.json` 的 `worldName` 字段（WX-CREATE-REQ-002）。
 * 文件缺失或解析失败时返回 `null`——不抛错、不阻断 `job_done`（finishSuccess 调用方镜像既有
 * "落盘失败不隐藏错误但不阻断" 纪律：这里用 console.warn 留痕，而不是空 catch）。
 */
export function readWorldNameFromDisk(worldId: string): string | null {
  try {
    const worldJsonPath = path.join(GENERATED_WORLDS_DIR, worldId, "config", "world.json");
    const raw = readFileSync(worldJsonPath, "utf-8");
    const parsed = JSON.parse(raw) as { worldName?: unknown };
    return typeof parsed.worldName === "string" ? parsed.worldName : null;
  } catch (err) {
    console.warn(
      `[CreateJobManager] failed to read worldName for world "${worldId}" (config/world.json missing or malformed):`,
      err,
    );
    return null;
  }
}

class CreateJobManager extends EventEmitter {
  private current: ActiveJob | null = null;

  hasActiveJob(): boolean {
    return this.current !== null && this.current.status === "running";
  }

  getJob(jobId: string): ActiveJob | null {
    if (this.current && this.current.jobId === jobId) return this.current;
    return null;
  }

  getCurrentJobId(): string | null {
    return this.current?.jobId ?? null;
  }

  getSnapshot(jobId: string): JobSnapshot | null {
    const job = this.getJob(jobId);
    if (!job) return null;
    return {
      jobId: job.jobId,
      status: job.status,
      prompt: job.prompt,
      sizeK: job.sizeK,
      phase: job.phase,
      step: job.step,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      worldId: job.worldId,
      worldName: job.worldName,
      error: job.error,
    };
  }

  getHistory(jobId: string): JobEvent[] {
    const job = this.getJob(jobId);
    return job ? [...job.events] : [];
  }

  cancelJob(jobId: string): void {
    const job = this.getJob(jobId);
    if (!job) {
      throw new Error("Job not found");
    }
    if (job.status !== "running") {
      throw new Error("Job is not running");
    }

    this.recordEvent(job, {
      kind: "log",
      at: Date.now(),
      stream: "stderr",
      line: "[CreateJobManager] Generation cancelled by user.",
    });
    try {
      job.child.kill("SIGTERM");
      setTimeout(() => {
        try {
          if (!job.child.killed) job.child.kill("SIGKILL");
        } catch {
          // Ignore kill errors during shutdown.
        }
      }, 5000).unref();
    } catch {
      // Ignore kill errors.
    }
    this.finishError(job, "Generation stopped by user");
  }

  startJob(params: {
    prompt: string;
    sizeK: 1 | 2 | 4;
    keepArtifacts?: boolean;
    /**
     * TEST-ONLY：追加到 create-grid-world.mjs 的 argv 末尾（例如 `["--fake"]`），供离线集成测试
     * 注入 `--fake`（`WORLDGEN_FAKE=1`）而不发真实网络请求（WX-CREATE-REQ-003）。生产路径
     * （`worlds-create.ts` 路由）永远不会传这个字段——保持 `startJob(params)` 对外公开契约不变。
     */
    __testOnlyExtraArgs?: string[];
  }): { jobId: string } {
    if (this.hasActiveJob()) {
      throw new JobConflictError(this.current!.jobId);
    }

    const prompt = params.prompt.trim();
    if (!prompt) {
      throw new Error("prompt is required");
    }
    if (![1, 2, 4].includes(params.sizeK)) {
      throw new Error("sizeK must be 1, 2, or 4");
    }
    // 链路 C 没有 KEEP_GENERATION_ARTIFACTS 的等价开关（它本就不删中间产物），
    // `keepArtifacts` 静默接受、不透传、不报错——向前兼容旧调用方多传一个用不上的字段。
    void params.keepArtifacts;

    const { cols, rows } = gridSizeForSizeK(params.sizeK);
    const jobId = `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const worldId = generateWorldId();

    const argv = buildSpawnArgs({ prompt, cols, rows, worldId, extraArgs: params.__testOnlyExtraArgs });

    const child = spawn(process.execPath, argv, {
      cwd: WORLDSPARK_ROOT,
      env: {
        ...process.env,
        FORCE_COLOR: "0",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    const job: ActiveJob = {
      jobId,
      prompt,
      sizeK: params.sizeK,
      child,
      startedAt: Date.now(),
      finishedAt: null,
      status: "running",
      phase: null,
      step: null,
      worldId,
      worldName: null,
      error: null,
      events: [],
      logTail: [],
      persistLines: [],
      hardTimeoutHandle: null,
    };

    this.current = job;

    this.recordEvent(job, {
      kind: "job_started",
      at: job.startedAt,
      jobId,
      prompt,
      sizeK: params.sizeK,
    });
    // worldId 已在 spawn 前主动确定，无需像旧代码那样等待子进程打印 "World ID:" 再反解。
    this.recordEvent(job, { kind: "world_id", at: Date.now(), worldId });

    this.attachLineReaders(job);

    child.on("error", (err) => {
      this.finishError(job, `failed to spawn create-grid-world: ${err.message}`);
    });

    child.on("close", (code, signal) => {
      if (job.status !== "running") return;
      if (code === 0) {
        this.finishSuccess(job);
      } else {
        const reason = signal ? `signal ${signal}` : `exit code ${code ?? "unknown"}`;
        this.finishError(job, `Generation failed (${reason})`);
      }
    });

    job.hardTimeoutHandle = setTimeout(() => {
      if (job.status !== "running") return;
      this.recordEvent(job, {
        kind: "log",
        at: Date.now(),
        stream: "stderr",
        line: `[CreateJobManager] Hard timeout (${HARD_TIMEOUT_MS}ms) reached, killing process...`,
      });
      try {
        job.child.kill("SIGTERM");
        setTimeout(() => {
          try {
            if (!job.child.killed) job.child.kill("SIGKILL");
          } catch {
            // Ignore kill errors during shutdown.
          }
        }, 5000).unref();
      } catch {
        // Ignore kill errors.
      }
      this.finishError(job, `Generation hard-timed out after ${HARD_TIMEOUT_MS}ms`);
    }, HARD_TIMEOUT_MS);
    job.hardTimeoutHandle.unref?.();

    return { jobId };
  }

  private attachLineReaders(job: ActiveJob) {
    if (!job.child.stdout || !job.child.stderr) return;

    const stdoutReader = readline.createInterface({ input: job.child.stdout });
    stdoutReader.on("line", (line) => this.handleLine(job, line, "stdout"));

    const stderrReader = readline.createInterface({ input: job.child.stderr });
    stderrReader.on("line", (line) => this.handleLine(job, line, "stderr"));
  }

  private handleLine(job: ActiveJob, rawLine: string, stream: "stdout" | "stderr") {
    const line = stripAnsi(rawLine).trimEnd();
    if (line.length === 0) return;

    job.logTail.push(line);
    if (job.logTail.length > MAX_LOG_BUFFER) {
      job.logTail.splice(0, job.logTail.length - MAX_LOG_BUFFER);
    }

    job.persistLines.push(`[${new Date().toISOString()}] [${stream}] ${line}`);
    if (job.persistLines.length > MAX_LOG_BUFFER) {
      job.persistLines.splice(0, job.persistLines.length - MAX_LOG_BUFFER);
    }

    this.recordEvent(job, { kind: "log", at: Date.now(), stream, line });

    this.parseProgress(job, line);
  }

  private parseProgress(job: ActiveJob, line: string) {
    const signal = parseCreateGridWorldLogLine(line, job.phase);
    if (!signal) return;

    job.phase = signal.phase;
    if (signal.kind === "phase") {
      job.step = null;
      this.recordEvent(job, { kind: "phase", at: Date.now(), phase: signal.phase, label: signal.label });
    } else {
      job.step = signal.step;
      this.recordEvent(job, {
        kind: "step",
        at: Date.now(),
        phase: signal.phase,
        step: signal.step,
        label: signal.label,
      });
    }
  }

  private finishSuccess(job: ActiveJob) {
    if (job.status !== "running") return;
    job.status = "done";
    job.finishedAt = Date.now();
    this.clearHardTimeout(job);
    if (job.worldId) {
      job.worldName = readWorldNameFromDisk(job.worldId);
    }
    this.flushPersistedLog(job);
    this.recordEvent(job, {
      kind: "job_done",
      at: job.finishedAt,
      worldId: job.worldId ?? "",
      worldName: job.worldName ?? undefined,
    });
  }

  private finishError(job: ActiveJob, message: string) {
    if (job.status !== "running") return;
    job.status = "error";
    job.finishedAt = Date.now();
    job.error = this.withLogHint(message, job.worldId);
    this.clearHardTimeout(job);
    this.flushPersistedLog(job);
    this.recordEvent(job, {
      kind: "job_error",
      at: job.finishedAt,
      message: job.error,
      tail: job.logTail.slice(-30),
    });
  }

  private clearHardTimeout(job: ActiveJob) {
    if (job.hardTimeoutHandle) {
      clearTimeout(job.hardTimeoutHandle);
      job.hardTimeoutHandle = null;
    }
  }

  private recordEvent(job: ActiveJob, event: JobEvent) {
    job.events.push(event);
    if (job.events.length > MAX_EVENT_BUFFER) {
      job.events.splice(0, job.events.length - MAX_EVENT_BUFFER);
    }
    this.emit("event", job.jobId, event);
  }

  /**
   * 落盘 `output/worlds/<worldId>/logs/generation.log`——只在 job 结束时调用一次（`finishSuccess`/
   * `finishError` 内），此时 `build-world.mjs` 的 `rmSync(worldDir)` 早已执行完毕，目录不会再被
   * 意外清空。写入失败（如磁盘满）只记警告、不抛错、不影响 job 状态本身（job 是否成功由子进程
   * exit code 决定，日志落盘只是辅助排障手段）。
   */
  private flushPersistedLog(job: ActiveJob) {
    if (!job.worldId) return;
    try {
      const logsDir = path.join(GENERATED_WORLDS_DIR, job.worldId, JOB_LOG_DIRNAME);
      mkdirSync(logsDir, { recursive: true });
      const logPath = path.join(logsDir, JOB_LOG_FILENAME);
      const header = [
        `=== WorldX Generation Log — ${new Date(job.startedAt).toISOString()} ===`,
        `Job ID: ${job.jobId}`,
        `World ID: ${job.worldId}`,
        `Prompt: ${job.prompt}`,
        "",
      ];
      writeFileSync(logPath, [...header, ...job.persistLines, ""].join("\n"));
    } catch (err) {
      console.warn(`[CreateJobManager] failed to persist generation log for job "${job.jobId}":`, err);
    }
  }

  private withLogHint(message: string, worldId: string | null): string {
    if (!worldId) return message;
    return `${message}. Check logs in output/worlds/${worldId}/${JOB_LOG_DIRNAME}/`;
  }
}

export class JobConflictError extends Error {
  constructor(public readonly activeJobId: string) {
    super(`Another world generation is already running: ${activeJobId}`);
    this.name = "JobConflictError";
  }
}

// Minimal ANSI color stripper; keeps the output readable for UI.
function stripAnsi(input: string): string {
  // eslint-disable-next-line no-control-regex
  return input.replace(/\[[0-9;]*[a-zA-Z]/g, "");
}

export const createJobManager = new CreateJobManager();
