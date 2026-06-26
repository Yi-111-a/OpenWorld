#!/usr/bin/env node
// scripts/harness/verify.mjs — Phase 0 离线门禁（WX-HARNESS-REQ-005 / AC-005）。
//
// 顺序执行：
//   1. 结构校验      node harness/validate-structure.mjs
//   2. 追踪链校验    node scripts/harness/verify-spec-links.mjs（含负向自检）
//   3. typecheck     server: tsc --noEmit
//   4. 测试          vitest run（离线，WX_OFFLINE=1）
// 全部通过后写出证据 manifest（含命令/各步骤退出码/UTC/commit/node）。
// 任一步骤失败 → 退出码 1。全程离线（不依赖真实 key / 外网）。

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { writeEvidenceManifest } from "./make-evidence.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

const STEPS = [
  { name: "structure", cmd: "node", args: ["harness/validate-structure.mjs"] },
  { name: "trace-links", cmd: "node", args: ["scripts/harness/verify-spec-links.mjs"] },
  { name: "typecheck-server", cmd: "npm", args: ["--prefix", "server", "run", "typecheck"] },
  { name: "typecheck-client", cmd: "npx", args: ["tsc", "--noEmit", "-p", "client"] },
  { name: "tests", cmd: "npx", args: ["vitest", "run"] },
];

function runStep(step) {
  const header = `\n===== [verify] ${step.name}: ${step.cmd} ${step.args.join(" ")} =====`;
  console.log(header);
  const res = spawnSync(step.cmd, step.args, {
    cwd: ROOT,
    shell: true,
    encoding: "utf-8",
    env: { ...process.env, WX_OFFLINE: "1" },
  });
  const out = `${res.stdout ?? ""}${res.stderr ?? ""}`;
  process.stdout.write(out);
  const exitCode = res.status ?? 1;
  return { name: step.name, exitCode, log: `${header}\n${out}\n[exit ${exitCode}]` };
}

function main() {
  const logs = [];
  const stepResults = [];
  let failed = false;

  for (const step of STEPS) {
    const r = runStep(step);
    logs.push(r.log);
    stepResults.push({ name: r.name, exitCode: r.exitCode });
    if (r.exitCode !== 0) {
      failed = true;
      break; // fail-fast：第一个失败步骤即停止。
    }
  }

  const exitCode = failed ? 1 : 0;
  const { manifestPath } = writeEvidenceManifest({
    command: "npm run verify",
    steps: stepResults,
    exitCode,
    logText: logs.join("\n") + `\n\n[verify] overall exit ${exitCode}\n`,
  });

  console.log(`\n[verify] evidence manifest -> ${manifestPath}`);
  console.log(`[verify] overall: ${failed ? "FAILED" : "OK"} (exit ${exitCode})`);
  process.exit(exitCode);
}

main();
