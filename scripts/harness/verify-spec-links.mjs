#!/usr/bin/env node
// scripts/harness/verify-spec-links.mjs — 追踪链校验（WX-HARNESS-REQ-005 / AC-005）。
//
// 规则：
//   - status 为 implemented / verified 的 requirement 必须有非空 tests 映射。
//   - status 为 verified 的 requirement 还必须有非空 evidence。
//   - approved（仅规划）不强制 tests/evidence。
//
// 内置「负向自检」：用一个故意缺测试的 implemented 夹具断言本校验会报错；
// 若夹具没有触发错误，说明门禁形同虚设 —— 直接判失败。

import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join, resolve } from "node:path";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** 返回错误信息数组；空数组表示通过。 */
export function checkTraceability(trace) {
  const errors = [];
  const reqs = trace?.requirements;
  if (!Array.isArray(reqs)) {
    return ["traceability: requirements 不是数组"];
  }
  for (const r of reqs) {
    const id = r?.id ?? "<无 id>";
    const status = r?.status;
    const tests = Array.isArray(r?.tests) ? r.tests : [];
    const evidence = Array.isArray(r?.evidence) ? r.evidence : [];

    if (status === "implemented" || status === "verified") {
      if (tests.length === 0) {
        errors.push(`${id}: status=${status} 但没有任何 test 映射`);
      }
    }
    if (status === "verified" && evidence.length === 0) {
      errors.push(`${id}: status=verified 但没有任何 evidence`);
    }
  }
  return errors;
}

function selfTest() {
  // 故意缺测试的 implemented requirement —— 必须被判错。
  const brokenFixture = {
    requirements: [
      { id: "WX-FAKE-REQ-001", status: "implemented", tests: [], evidence: [] },
    ],
  };
  const errs = checkTraceability(brokenFixture);
  if (errs.length === 0) {
    throw new Error(
      "自检失败：缺测试的 implemented requirement 未被追踪链校验拦截（门禁失效）",
    );
  }
}

function main() {
  // 1) 负向自检：先证明校验器真的会拦错。
  selfTest();

  // 2) 校验真实追踪矩阵。
  const tracePath = join(ROOT, "harness", "requirement-traceability.json");
  const trace = JSON.parse(readFileSync(tracePath, "utf-8"));
  const errors = checkTraceability(trace);

  if (errors.length > 0) {
    console.error("TRACE-LINK CHECK FAILED:");
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }
  console.log("TRACE-LINK CHECK OK（含负向自检通过）");
  process.exit(0);
}

// 仅在被直接运行时执行 main（被 import 时只暴露 checkTraceability）。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
