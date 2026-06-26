#!/usr/bin/env node
// harness/validate-structure.mjs
// TASK-P0-001 / WX-HARNESS-TEST-001 — Harness 结构与 Requirement 纪律校验（verify 雏形）。
//
// 校验 WX-HARNESS-AC-001：
//   1. harness/requirement-traceability.json 与 harness/status.json 存在且符合各自 schema。
//   2. 每个 Phase 0 requirement 在 spec/001 有唯一标题。
//   3. 每个 Phase 0 requirement 在 traceability 有条目。
//   4. tasks/phase-*.yaml 通过 task schema 校验（AC 仅要求 phase-0，本脚本一并校验全部任务文件以加固纪律）。
//
// 零外部依赖：仅用 Node 内置模块。包含一个 JSON Schema 子集校验器与一个受限 YAML 解析器
// （仅支持本仓库 tasks/*.yaml 实际用到的形状：顶层标量键、`- ` 列表项映射、`[a, b]` flow 数组、
//  双引号字符串；不支持锚点/多行/块标量/嵌套块序列）。真正的 `npm run verify` 串联见 TASK-P0-005。

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const errors = [];
const checks = [];
function ok(msg) { checks.push(`PASS ${msg}`); }
function fail(msg) { errors.push(msg); checks.push(`FAIL ${msg}`); }

// ---------- 受限 YAML 解析器（仅本仓库 tasks/*.yaml 形状） ----------
function parseFlowArray(s) {
  const inner = s.slice(1, -1);
  if (!inner.trim()) return [];
  const items = [];
  let cur = '';
  let inQ = false;
  for (const ch of inner) {
    if (ch === '"') { inQ = !inQ; continue; }
    if (ch === ',' && !inQ) { items.push(cur); cur = ''; continue; }
    cur += ch;
  }
  items.push(cur);
  return items.map((x) => x.trim()).filter((x) => x.length > 0).map((x) => x.replace(/^"(.*)"$/, '$1'));
}

function parseValue(raw) {
  const s = raw.trim();
  if (s.startsWith('[') && s.endsWith(']')) return parseFlowArray(s);
  return s.replace(/^"(.*)"$/, '$1');
}

function parseTasksYaml(text, file) {
  const lines = text.split(/\r?\n/);
  const root = {};
  const tasks = [];
  let current = null;
  let inTasks = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw.trim() || raw.trimStart().startsWith('#')) continue;
    const indent = raw.length - raw.trimStart().length;
    const line = raw.trim();
    if (indent === 0) {
      const m = line.match(/^([A-Za-z_]\w*):\s*(.*)$/);
      if (!m) { fail(`${file}: 第 ${i + 1} 行无法解析顶层键: "${line}"`); continue; }
      if (m[1] === 'tasks') { inTasks = true; }
      else { root[m[1]] = parseValue(m[2]); inTasks = false; }
    } else if (inTasks && line.startsWith('- ')) {
      current = {};
      tasks.push(current);
      const rest = line.slice(2);
      const m = rest.match(/^([A-Za-z_]\w*):\s*(.*)$/);
      if (m) current[m[1]] = parseValue(m[2]);
    } else if (inTasks && current) {
      const m = line.match(/^([A-Za-z_]\w*):\s*(.*)$/);
      if (m) current[m[1]] = parseValue(m[2]);
      else fail(`${file}: 第 ${i + 1} 行无法解析任务字段: "${line}"`);
    }
  }
  root.tasks = tasks;
  return root;
}

// ---------- JSON Schema 子集校验器 ----------
function typeOf(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v; // object | string | number | boolean
}

function matchesType(v, type) {
  const types = Array.isArray(type) ? type : [type];
  return types.some((t) => typeOf(v) === t);
}

function validate(data, schema, path, errs) {
  if (schema.type && !matchesType(data, schema.type)) {
    errs.push(`${path}: 期望类型 ${JSON.stringify(schema.type)}，实际 ${typeOf(data)}`);
    return; // 类型不符，后续检查无意义
  }
  if (schema.enum && !schema.enum.includes(data)) {
    errs.push(`${path}: 值 ${JSON.stringify(data)} 不在枚举 ${JSON.stringify(schema.enum)} 内`);
  }
  if (typeof data === 'string') {
    if (schema.minLength != null && data.length < schema.minLength) {
      errs.push(`${path}: 字符串长度 ${data.length} < minLength ${schema.minLength}`);
    }
    if (schema.pattern && !new RegExp(schema.pattern).test(data)) {
      errs.push(`${path}: "${data}" 不匹配 pattern /${schema.pattern}/`);
    }
  }
  if (typeOf(data) === 'array') {
    if (schema.minItems != null && data.length < schema.minItems) {
      errs.push(`${path}: 数组长度 ${data.length} < minItems ${schema.minItems}`);
    }
    if (schema.items) {
      data.forEach((item, idx) => validate(item, schema.items, `${path}[${idx}]`, errs));
    }
  }
  if (typeOf(data) === 'object') {
    for (const req of schema.required || []) {
      if (!(req in data)) errs.push(`${path}: 缺少必填字段 "${req}"`);
    }
    if (schema.additionalProperties === false && schema.properties) {
      for (const key of Object.keys(data)) {
        if (!(key in schema.properties)) errs.push(`${path}: 出现未声明字段 "${key}"`);
      }
    }
    for (const [key, sub] of Object.entries(schema.properties || {})) {
      if (key in data) validate(data[key], sub, `${path}.${key}`, errs);
    }
  }
}

function loadJson(rel) {
  const p = join(ROOT, rel);
  if (!existsSync(p)) { fail(`${rel} 不存在`); return null; }
  try { return JSON.parse(readFileSync(p, 'utf8')); }
  catch (e) { fail(`${rel} 不是合法 JSON: ${e.message}`); return null; }
}

function validateFile(rel, data, schema) {
  if (data == null) return;
  const errs = [];
  validate(data, schema, rel, errs);
  if (errs.length) errs.forEach((e) => fail(e));
  else ok(`${rel} 符合 ${schema.title}`);
}

// ---------- 主流程 ----------
const taskSchema = loadJson('harness/schemas/task.schema.json');
const traceSchema = loadJson('harness/schemas/traceability.schema.json');
const statusSchema = loadJson('harness/schemas/status.schema.json');

// 1) status / traceability 符合各自 schema
const status = loadJson('harness/status.json');
const trace = loadJson('harness/requirement-traceability.json');
if (statusSchema) validateFile('harness/status.json', status, statusSchema);
if (traceSchema) validateFile('harness/requirement-traceability.json', trace, traceSchema);

// 4) 所有 tasks/phase-*.yaml 通过 task schema
const tasksDir = join(ROOT, 'tasks');
const taskFiles = existsSync(tasksDir)
  ? readdirSync(tasksDir).filter((f) => /^phase-\d+\.yaml$/.test(f)).sort()
  : [];
if (!taskFiles.includes('phase-0.yaml')) fail('tasks/phase-0.yaml 不存在');
const parsedTasks = {};
for (const f of taskFiles) {
  const rel = `tasks/${f}`;
  let parsed = null;
  try { parsed = parseTasksYaml(readFileSync(join(tasksDir, f), 'utf8'), rel); }
  catch (e) { fail(`${rel} 解析失败: ${e.message}`); continue; }
  parsedTasks[f] = parsed;
  if (taskSchema) validateFile(rel, parsed, taskSchema);
}

// 2) + 3) Phase 0 requirement 在 spec/001 有唯一标题，且在 traceability 有条目
const specPath = join(ROOT, 'spec', '001-phase-0-harness-bootstrap.md');
if (!existsSync(specPath)) {
  fail('spec/001-phase-0-harness-bootstrap.md 不存在');
} else {
  const specText = readFileSync(specPath, 'utf8');
  const headingRe = /^###\s+(WX-[A-Z]+-REQ-\d{3})\s+(.+?)\s*$/gm;
  const titles = new Map(); // id -> title
  const seenTitle = new Map(); // title -> id
  let m;
  while ((m = headingRe.exec(specText)) !== null) {
    const [, id, title] = m;
    if (titles.has(id)) fail(`spec/001 中 requirement ${id} 重复出现`);
    titles.set(id, title);
    if (seenTitle.has(title)) fail(`spec/001 中标题 "${title}" 被 ${seenTitle.get(title)} 与 ${id} 共用（标题不唯一）`);
    seenTitle.set(title, id);
  }
  if (titles.size === 0) fail('spec/001 未解析到任何 WX-*-REQ-* 标题');
  else ok(`spec/001 解析到 ${titles.size} 个 Phase 0 requirement，标题均唯一`);

  const traceIds = new Set((trace?.requirements || []).map((r) => r.id));
  for (const id of titles.keys()) {
    if (!traceIds.has(id)) fail(`Phase 0 requirement ${id} 在 traceability 中无条目`);
  }
  if ([...titles.keys()].every((id) => traceIds.has(id)) && titles.size > 0) {
    ok('所有 Phase 0 requirement 均在 traceability 有条目');
  }

  // 加固：phase-0.yaml 引用的 requirement / AC 必须在 spec 出现
  const p0 = parsedTasks['phase-0.yaml'];
  if (p0) {
    for (const t of p0.tasks) {
      for (const reqId of t.requirements || []) {
        if (!titles.has(reqId) && reqId.includes('-REQ-')) {
          // 允许跨 Phase 共享红线 requirement（如 WX-SEC-REQ-001）出现在 spec/001
          if (!specText.includes(reqId)) fail(`${t.id} 引用的 requirement ${reqId} 未在 spec/001 定义`);
        }
      }
    }
  }
}

// ---------- 输出 ----------
for (const c of checks) console.log(c);
console.log('');
if (errors.length) {
  console.error(`STRUCTURE VALIDATION FAILED — ${errors.length} 个问题`);
  process.exit(1);
}
console.log(`STRUCTURE VALIDATION OK — ${checks.length} 项通过`);
process.exit(0);
