// generators/economy/src/vendor-generator.mjs
// 由世界角色确定性生成 vendors.json（Phase 3 / WX-ECON-REQ-003）。
// 附加文件：world.json/适配器零改动，服务端直接读 config/vendors.json。
// 纯确定性（FNV 播种、无挂钟/未播种随机）→ 同输入逐字节一致，可进 CI。

import { readFileSync, writeFileSync, readdirSync, existsSync } from "fs";
import { join, dirname, resolve } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { occupationFor } from "./occupations.mjs";

function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// 由字符串种子派生的确定性 PRNG（mulberry32）。
function seededRng(seedStr) {
  let a = fnv1a(seedStr);
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function intIn(rng, lo, hi) {
  return lo + Math.floor(rng() * (hi - lo + 1));
}

/**
 * 由一组角色 profile 确定性产出 vendors 记录。
 * @param {Array<{id:string, role?:string, name?:string, tags?:string[], coreMotivation?:string, motivation?:string, personality?:string}>} profiles
 * @param {{ seed:string, lang:'zh'|'en' }} opts
 * @returns {{ schemaVersion:number, vendors: Record<string, {occupation:string, goods:Array<{goodId:string,name:string,kind:string,unitPrice:number,qty:number}>}> }}
 */
export function buildVendors(profiles, opts) {
  const lang = opts.lang === "en" ? "en" : "zh";
  const baseSeed = String(opts.seed || "worldx");
  const vendors = {};

  // 角色按 id 排序，保证遍历与输出顺序确定。
  const sorted = [...profiles].filter((p) => p && p.id).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  for (const p of sorted) {
    const text = `${p.role || ""} ${p.name || ""} ${(p.tags || []).join(" ")} ${p.coreMotivation || p.motivation || ""} ${p.personality || ""}`;
    const occ = occupationFor(text);
    const rng = seededRng(`${baseSeed}:${p.id}:vendor`);

    // 取 2–4 种货（不超过该职业模板数量）。
    const count = Math.min(occ.goods.length, intIn(rng, 2, 4));
    const goods = occ.goods.slice(0, count).map((t, i) => ({
      goodId: `good-${p.id}-${i + 1}`,
      name: lang === "en" ? t.nameEn : t.nameZh,
      kind: t.kind,
      unitPrice: intIn(rng, t.priceLo, t.priceHi),
      qty: intIn(rng, 2, 6),
    }));

    vendors[p.id] = {
      occupation: lang === "en" ? occ.occupationEn : occ.occupationZh,
      goods,
    };
  }

  return { schemaVersion: 1, vendors };
}

/** 读世界目录里的角色 profile（config/characters/*.json 或 characters/*.json）。 */
function readProfiles(worldDir) {
  for (const sub of [join("config", "characters"), "characters"]) {
    const dir = join(worldDir, sub);
    if (!existsSync(dir)) continue;
    const files = readdirSync(dir).filter((f) => f.endsWith(".json") && f !== "characters.json" && f !== "characters-index.json");
    if (files.length === 0) continue;
    return files.map((f) => JSON.parse(readFileSync(join(dir, f), "utf-8")));
  }
  return [];
}

/** 读世界 contentLanguage + 一个稳定种子（worldName/originalPrompt）。 */
function readWorldMeta(worldDir) {
  for (const cand of [join(worldDir, "config", "world.json"), join(worldDir, "world.json")]) {
    if (existsSync(cand)) {
      const w = JSON.parse(readFileSync(cand, "utf-8"));
      const lang = w.contentLanguage === "en" ? "en" : "zh";
      const seed = String(w.worldName || w.originalPrompt || "worldx");
      return { lang, seed };
    }
  }
  return { lang: "zh", seed: "worldx" };
}

/** 对一个世界目录生成并写出 config/vendors.json（确定性）。返回写出的对象。 */
export function writeVendorsJson(worldDir) {
  const profiles = readProfiles(worldDir);
  const { lang, seed } = readWorldMeta(worldDir);
  const data = buildVendors(profiles, { seed, lang });
  const outDir = existsSync(join(worldDir, "config")) ? join(worldDir, "config") : worldDir;
  writeFileSync(join(outDir, "vendors.json"), JSON.stringify(data, null, 2));
  return data;
}

// CLI：node generators/economy/src/vendor-generator.mjs <worldDir>
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const arg = process.argv[2];
  if (!arg) {
    console.error("用法：node generators/economy/src/vendor-generator.mjs <worldDir>");
    process.exit(1);
  }
  const worldDir = resolve(__dirname, "../../..", arg);
  const data = writeVendorsJson(worldDir);
  console.log(`vendors.json written: ${Object.keys(data.vendors).length} vendors -> ${worldDir}`);
}
