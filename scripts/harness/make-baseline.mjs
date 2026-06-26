#!/usr/bin/env node
// scripts/harness/make-baseline.mjs — 重新生成 Phase 0 离线基线 baseline.json。
// 通过 WX_BASELINE_REWRITE=1 运行 baseline 测试，强制覆盖写入基线文件。
// 用法：node scripts/harness/make-baseline.mjs

import { spawnSync } from "node:child_process";

const res = spawnSync(
  "npx",
  ["vitest", "run", "test/baseline.test.ts"],
  {
    stdio: "inherit",
    shell: true,
    env: { ...process.env, WX_BASELINE_REWRITE: "1", WX_OFFLINE: "1" },
  },
);

process.exit(res.status ?? 1);
