// test/create-job-manager.test.ts — spec/033，WX-CREATE-REQ-001~003。
//
// "/create" 一句话创建世界改接链路 C（generators/worldgen/create-grid-world.mjs）之后，
// server/src/core/create-job-manager.ts 的单测 + 一个真实 --fake 子进程集成测试。
//
// 覆盖：
//   - WX-CREATE-AC-001a：gridSizeForSizeK(1/2/4) 三个输入。
//   - WX-CREATE-AC-001b：buildSpawnArgs() 拼出的 argv 第一项是 create-grid-world.mjs 绝对路径，
//     含 --sprite-provider=apimart，不再指向 orchestrator。
//   - WX-CREATE-AC-002a：parseCreateGridWorldLogLine() 喂入真实日志逐行样例，phase 依次为
//     1→2→3→4→4(narrative step)→5，不出现 undefined/NaN。
//   - WX-CREATE-AC-002b/002c：readWorldNameFromDisk() 磁盘产物读取（存在→读到值；缺失→null 不抛错）。
//   - WX-CREATE-AC-003a：startJob() 真实 spawn 一个 WORLDGEN_FAKE=1 的 create-grid-world.mjs 子进程
//     （离线确定性、零网络请求），事件流跑到 job_done、output/worlds/<worldId>/config/world.json
//     真实存在于磁盘，测试结束清理生成目录。
//
// 真实子进程测试全程 --fake（WORLDGEN_FAKE=1），不发任何网络请求。

import { describe, it, expect, afterEach } from "vitest";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { REPO_ROOT } from "./helpers/world-harness.js";

type CreateJobManagerModule = typeof import("../server/src/core/create-job-manager.js");

const CREATE_JOB_MANAGER_URL = pathToFileURL(
  join(REPO_ROOT, "server", "src", "core", "create-job-manager.ts"),
).href;

async function loadCreateJobManager(): Promise<CreateJobManagerModule> {
  return (await import(CREATE_JOB_MANAGER_URL)) as CreateJobManagerModule;
}

describe("gridSizeForSizeK（WX-CREATE-AC-001a）— 纯函数网格尺寸映射", () => {
  it("1 → {cols:1, rows:1}（单场景，最快）", async () => {
    const { gridSizeForSizeK } = await loadCreateJobManager();
    expect(gridSizeForSizeK(1)).toEqual({ cols: 1, rows: 1 });
  });

  it("2 → {cols:2, rows:2}（默认，小镇规模）", async () => {
    const { gridSizeForSizeK } = await loadCreateJobManager();
    expect(gridSizeForSizeK(2)).toEqual({ cols: 2, rows: 2 });
  });

  it("4 → {cols:3, rows:3}（大世界）", async () => {
    const { gridSizeForSizeK } = await loadCreateJobManager();
    expect(gridSizeForSizeK(4)).toEqual({ cols: 3, rows: 3 });
  });
});

describe("buildSpawnArgs（WX-CREATE-AC-001b）— 子进程 argv 拼装", () => {
  it("第一项是 create-grid-world.mjs 绝对路径（而非 orchestrator），含 --sprite-provider=apimart", async () => {
    const { buildSpawnArgs, CREATE_GRID_WORLD_ENTRY } = await loadCreateJobManager();
    const argv = buildSpawnArgs({
      prompt: "一个安静的渔村",
      cols: 2,
      rows: 2,
      worldId: "world_test123",
    });

    expect(argv[0]).toBe(CREATE_GRID_WORLD_ENTRY);
    expect(argv[0].endsWith(join("generators", "worldgen", "create-grid-world.mjs"))).toBe(true);
    expect(argv.some((a) => a.includes("orchestrator"))).toBe(false);
    expect(argv).toContain("一个安静的渔村");
    expect(argv).toContain("2");
    expect(argv).toContain("--world-id=world_test123");
    expect(argv).toContain("--sprite-provider=apimart");
  });

  it("extraArgs 追加在末尾（测试专用注入通道，例如 --fake）", async () => {
    const { buildSpawnArgs } = await loadCreateJobManager();
    const argv = buildSpawnArgs({
      prompt: "p",
      cols: 1,
      rows: 1,
      worldId: "world_x",
      extraArgs: ["--fake"],
    });
    expect(argv[argv.length - 1]).toBe("--fake");
  });
});

describe("generateWorldId — 纯函数 worldId 生成", () => {
  it("形如 world_<数字> 且对相同 now/rand 确定性一致", async () => {
    const { generateWorldId } = await loadCreateJobManager();
    const a = generateWorldId(1_700_000_000_000, "abcdef");
    const b = generateWorldId(1_700_000_000_000, "abcdef");
    expect(a).toBe(b);
    expect(a).toMatch(/^world_\d+_abcdef$/);
  });
});

describe("parseCreateGridWorldLogLine（WX-CREATE-AC-002a）— 链路 C 日志格式解析", () => {
  // 真实日志逐行样例（脱敏后，来自 create-grid-world.mjs 源码里的 console.log 格式，
  // 与 spec/033 §2 引用的格式一致；两个角色精灵子进度行覆盖 AC-002a 的 "granularity" 要求）。
  const REAL_LOG_SAMPLE = [
    "[create-grid-world] --fake：离线确定性模式（WORLDGEN_FAKE=1），角色精灵生成将被跳过",
    "[create-grid-world] 画风检测：用户未指定画风，默认注入像素风（已注入像素风后缀）",
    "[create-grid-world] runId=20260710-101010",
    "[create-grid-world] 网格=2×2 density=1.5 worldId=worldgen-20260710-101010",
    '[create-grid-world] prompt="一个安静的边境哨站小镇"',
    "[create-grid-world] (1/5) 设计层 runDesign …",
    "[create-grid-world] ✓ 设计完成 —— 地块=4 角色=6",
    "[create-grid-world] (2/5) 出图层 runArt …",
    "[create-grid-world] ✓ 出图完成 —— tiles/ + stitched.png",
    "[create-grid-world] (3/5) 碰撞层 runCollision …",
    "[create-grid-world] ✓ 碰撞完成 —— walk/cell_R_C/05-walkable-grid.json",
    "[create-grid-world] (4/5) 组装层 runBuild …",
    "[create-grid-world] ✓ 组装完成 —— output/worlds/worldgen-20260710-101010",
    "[create-grid-world] (4.5/5) 叙事层 applyNarrativeLayer …",
    "[create-grid-world] ✓ 叙事层完成 —— 势力=2 主线段数=4 个人目标=3",
    "[create-grid-world] (5/5) 角色精灵生成 generate-world-npc.mjs …",
    "[create-grid-world] 生成角色精灵 npc_a（铁匠老陈）…",
    "[create-grid-world] 生成角色精灵 npc_b（茶馆老板）…",
    "[create-grid-world] ✓ 角色精灵完成 —— 2/2 成功",
    "[create-grid-world] ========== 全链路完成（12.3s）==========",
  ];

  it("phase 依次为 1→2→3→4→4(narrative step)→5，不出现 undefined/NaN", async () => {
    const { parseCreateGridWorldLogLine } = await loadCreateJobManager();

    let phase: 1 | 2 | 3 | 4 | 5 | null = null;
    const signals: NonNullable<ReturnType<typeof parseCreateGridWorldLogLine>>[] = [];
    for (const line of REAL_LOG_SAMPLE) {
      const signal = parseCreateGridWorldLogLine(line, phase);
      if (!signal) continue;
      expect(signal.phase).toBeDefined();
      expect(Number.isNaN(signal.phase)).toBe(false);
      signals.push(signal);
      phase = signal.phase;
    }

    // 前 6 个信号对应 "(N/5)" 序列本身：1,2,3,4,4(narrative step),5。
    const phaseSequence = signals.slice(0, 6);
    expect(phaseSequence.map((s) => s.phase)).toEqual([1, 2, 3, 4, 4, 5]);
    expect(phaseSequence.map((s) => s.kind)).toEqual([
      "phase",
      "phase",
      "phase",
      "phase",
      "step",
      "phase",
    ]);
    expect(phaseSequence[4]).toMatchObject({ kind: "step", phase: 4, step: "narrative" });

    // 之后两个信号是角色精灵子进度行，归到 phase 5 下，label 用角色名。
    const spriteSignals = signals.slice(6);
    expect(spriteSignals).toEqual([
      { kind: "step", phase: 5, step: "sprite:npc_a", label: "铁匠老陈" },
      { kind: "step", phase: 5, step: "sprite:npc_b", label: "茶馆老板" },
    ]);
  });

  it("不匹配任何已知格式的行返回 null（例如 ✓ 摘要行/分隔线）", async () => {
    const { parseCreateGridWorldLogLine } = await loadCreateJobManager();
    expect(parseCreateGridWorldLogLine("[create-grid-world] ✓ 设计完成 —— 地块=4 角色=6", 1)).toBeNull();
    expect(
      parseCreateGridWorldLogLine("[create-grid-world] ========== 全链路完成（12.3s）==========", 5),
    ).toBeNull();
  });
});

describe("readWorldNameFromDisk（WX-CREATE-AC-002b / AC-002c）— finishSuccess 磁盘产物读取", () => {
  const testWorldId = "test-create-job-manager-readworldname";
  const testWorldConfigDir = join(REPO_ROOT, "output", "worlds", testWorldId, "config");

  afterEach(() => {
    rmSync(join(REPO_ROOT, "output", "worlds", testWorldId), { recursive: true, force: true });
  });

  it("AC-002b — config/world.json 存在且含 worldName 字段 → 返回该字符串", async () => {
    const { readWorldNameFromDisk } = await loadCreateJobManager();
    mkdirSync(testWorldConfigDir, { recursive: true });
    writeFileSync(join(testWorldConfigDir, "world.json"), JSON.stringify({ worldName: "测试渔村" }));

    expect(readWorldNameFromDisk(testWorldId)).toBe("测试渔村");
  });

  it("AC-002c — config/world.json 缺失 → 返回 null，不抛错，不阻断调用方", async () => {
    const { readWorldNameFromDisk } = await loadCreateJobManager();
    expect(() => readWorldNameFromDisk("this-world-id-does-not-exist-anywhere")).not.toThrow();
    expect(readWorldNameFromDisk("this-world-id-does-not-exist-anywhere")).toBeNull();
  });

  it("AC-002c — config/world.json 存在但不是合法 JSON → 返回 null，不抛错", async () => {
    const { readWorldNameFromDisk } = await loadCreateJobManager();
    mkdirSync(testWorldConfigDir, { recursive: true });
    writeFileSync(join(testWorldConfigDir, "world.json"), "{ not valid json ");

    expect(() => readWorldNameFromDisk(testWorldId)).not.toThrow();
    expect(readWorldNameFromDisk(testWorldId)).toBeNull();
  });
});

describe("startJob() 真实 --fake 子进程集成测试（WX-CREATE-AC-003a）", () => {
  let cleanupWorldId: string | null = null;

  afterEach(() => {
    if (cleanupWorldId) {
      rmSync(join(REPO_ROOT, "output", "worlds", cleanupWorldId), { recursive: true, force: true });
      cleanupWorldId = null;
    }
  });

  it(
    "离线确定性 create-grid-world.mjs --fake 子进程跑到 job_done；config/world.json 真实落盘；测试后清理",
    async () => {
      const { createJobManager } = await loadCreateJobManager();

      const { jobId } = createJobManager.startJob({
        prompt: "一个安静的边境哨站小镇",
        sizeK: 1,
        keepArtifacts: false,
        __testOnlyExtraArgs: ["--fake"],
      });

      type TerminalEvent =
        | { kind: "job_done"; at: number; worldId: string; worldName?: string }
        | { kind: "job_error"; at: number; message: string; tail: string[] };

      const finalEvent = await new Promise<TerminalEvent>((resolve, reject) => {
        const timeoutHandle = setTimeout(() => {
          createJobManager.off("event", listener);
          reject(new Error("timed out waiting for job_done/job_error from --fake subprocess"));
        }, 90_000);

        function listener(eventJobId: string, event: TerminalEvent) {
          if (eventJobId !== jobId) return;
          if (event.kind === "job_done" || event.kind === "job_error") {
            clearTimeout(timeoutHandle);
            createJobManager.off("event", listener);
            resolve(event);
          }
        }

        createJobManager.on("event", listener);
      });

      // 无论成功与否，只要子进程报告了 worldId 就要清理，避免测试残留（try/finally 保证即便
      // 下面的断言失败也会清理——不留 output/worlds/ 垃圾目录）。
      const snapshot = createJobManager.getSnapshot(jobId);
      if (snapshot?.worldId) cleanupWorldId = snapshot.worldId;

      try {
        expect(finalEvent.kind).toBe("job_done");
        if (finalEvent.kind !== "job_done") return; // narrows for TS below; unreachable given assertion above

        expect(finalEvent.worldId).toBeTruthy();
        cleanupWorldId = finalEvent.worldId;

        const worldJsonPath = join(REPO_ROOT, "output", "worlds", finalEvent.worldId, "config", "world.json");
        expect(existsSync(worldJsonPath)).toBe(true);

        const worldJson = JSON.parse(readFileSync(worldJsonPath, "utf-8")) as { worldName?: unknown };
        expect(typeof worldJson.worldName).toBe("string");
        // finishSuccess() 从磁盘读到的 worldName 应与磁盘上的实际内容一致（WX-CREATE-AC-002b，
        // 端到端验证 —— 不只是单独测 readWorldNameFromDisk()，而是证明 startJob→finishSuccess
        // 的真实接线也读到了正确的值）。
        expect(finalEvent.worldName).toBe(worldJson.worldName);

        const finalSnapshot = createJobManager.getSnapshot(jobId);
        expect(finalSnapshot?.status).toBe("done");
        expect(finalSnapshot?.worldName).toBe(worldJson.worldName);

        // 回归守卫：build-world.mjs 的组装步骤会 rmSync 整个 worldDir 再重建（真实创建世界请求
        // 已复现确认），日志文件必须在 job 结束后才落盘（flushPersistedLog），不能在运行途中
        // 逐行 append——否则会被这次 rmSync 连同目录一起清空，job 结束时 logs/generation.log
        // 完全不存在。
        const logPath = join(REPO_ROOT, "output", "worlds", finalEvent.worldId, "logs", "generation.log");
        expect(existsSync(logPath)).toBe(true);
        const logContent = readFileSync(logPath, "utf-8");
        expect(logContent).toContain(`World ID: ${finalEvent.worldId}`);
        expect(logContent.length).toBeGreaterThan(0);
      } finally {
        // afterEach 也会基于 cleanupWorldId 清理；这里不需要重复 rmSync。
      }
    },
    120_000,
  );
});
