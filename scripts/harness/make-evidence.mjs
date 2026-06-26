#!/usr/bin/env node
// scripts/harness/make-evidence.mjs — 生成 Phase 0 证据 manifest（WX-HARNESS-REQ-005）。
//
// 导出 writeEvidenceManifest(results) 供 verify.mjs 调用，也可独立运行（生成一个
// 仅含环境信息的最小 manifest）。manifest 含：命令、各步骤退出码、UTC、git commit、
// node 版本。证据对应当前 git commit。

import { mkdirSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join, resolve } from "node:path";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

function safeExec(cmd) {
  try {
    return execSync(cmd, { cwd: ROOT, stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return "unknown";
  }
}

export function gitCommit() {
  return safeExec("git rev-parse HEAD");
}

export function gitShort() {
  return safeExec("git rev-parse --short HEAD");
}

export function gitDirty() {
  const out = safeExec("git status --porcelain");
  return out === "unknown" ? "unknown" : out.length > 0;
}

/**
 * 写出证据 manifest。results: { command, steps:[{name,exitCode}], exitCode, logText? }
 * 返回 { dir, manifestPath }。
 */
export function writeEvidenceManifest(results = {}) {
  const phase = process.env.WX_PHASE || "phase-0";
  const utc = new Date().toISOString();
  const stamp = utc.replace(/[:.]/g, "-").replace("T", "_").slice(0, 19);
  const short = gitShort();
  const dir = join(ROOT, "evidence", phase, `${stamp}-${short}`);
  mkdirSync(dir, { recursive: true });

  const manifest = {
    phase,
    command: results.command ?? "npm run verify",
    cwd: "WorldX",
    utc,
    gitCommit: gitCommit(),
    gitShort: short,
    gitDirty: gitDirty(),
    node: process.version,
    exitCode: results.exitCode ?? 0,
    steps: results.steps ?? [],
    artifacts: results.logText ? ["verify-log.txt"] : [],
  };

  const manifestJson = JSON.stringify(manifest, null, 2) + "\n";
  writeFileSync(join(dir, "manifest.json"), manifestJson, "utf-8");
  if (results.logText) {
    writeFileSync(join(dir, "verify-log.txt"), results.logText, "utf-8");
  }

  // 同时刷新一个稳定的 latest/ 副本，供追踪矩阵长期引用（不随时间戳变化）。
  const latestDir = join(ROOT, "evidence", phase, "latest");
  mkdirSync(latestDir, { recursive: true });
  writeFileSync(join(latestDir, "manifest.json"), manifestJson, "utf-8");
  if (results.logText) {
    writeFileSync(join(latestDir, "verify-log.txt"), results.logText, "utf-8");
  }

  return { dir, manifestPath: join(dir, "manifest.json") };
}

// 独立运行：生成一个最小 manifest。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { manifestPath } = writeEvidenceManifest({
    command: "node scripts/harness/make-evidence.mjs",
    steps: [],
    exitCode: 0,
  });
  console.log(`wrote ${manifestPath}`);
}
