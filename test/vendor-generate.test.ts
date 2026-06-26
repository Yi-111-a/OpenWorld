import { describe, it, expect } from "vitest";
import { buildVendors } from "../generators/economy/src/vendor-generator.mjs";
import { occupationFor, DEFAULT_OCCUPATION } from "../generators/economy/src/occupations.mjs";

// WX-ECON-REQ-003 / WX-ECON-TEST-003 —— vendors 生成：确定性、价格/数量在量化区间、职业匹配。

const profiles = [
  { id: "npc_a", role: "绸缎商贾", name: "王掌柜" },
  { id: "npc_b", role: "药铺郎中", name: "李大夫" },
  { id: "npc_c", role: "路人甲", name: "某人" },
];

describe("buildVendors：确定性 + 区间 + 职业", () => {
  it("同输入两次生成逐字段一致（确定性，可进 CI）", () => {
    const a = buildVendors(profiles, { seed: "汴京夜肆", lang: "zh" });
    const b = buildVendors(profiles, { seed: "汴京夜肆", lang: "zh" });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("每个 NPC 有 2–4 种货，单价≥1、数量 2–6", () => {
    const { vendors } = buildVendors(profiles, { seed: "s1", lang: "zh" });
    for (const npcId of Object.keys(vendors)) {
      const goods = vendors[npcId].goods;
      expect(goods.length).toBeGreaterThanOrEqual(2);
      expect(goods.length).toBeLessThanOrEqual(4);
      for (const g of goods) {
        expect(g.unitPrice).toBeGreaterThanOrEqual(1);
        expect(g.qty).toBeGreaterThanOrEqual(2);
        expect(g.qty).toBeLessThanOrEqual(6);
        expect(g.goodId).toContain(npcId);
        expect(typeof g.name).toBe("string");
        expect(g.name.length).toBeGreaterThan(0);
      }
    }
  });

  it("职业按关键词匹配；无匹配回退货郎", () => {
    expect(occupationFor("绸缎商贾 王掌柜").key).toBe("merchant");
    expect(occupationFor("药铺郎中").key).toBe("healer");
    expect(occupationFor("寺中僧人").key).toBe("monk");
    expect(occupationFor("路人甲").key).toBe(DEFAULT_OCCUPATION.key);
  });

  it("zh 世界用中文货名（不与英文混排）", () => {
    const { vendors } = buildVendors(profiles, { seed: "s1", lang: "zh" });
    const names = Object.values(vendors).flatMap((v) => v.goods.map((g) => g.name));
    // 至少一项含中日韩统一表意文字，且无纯 ASCII 字母词混入中文世界。
    expect(names.some((n) => /[一-鿿]/.test(n))).toBe(true);
    expect(names.every((n) => !/^[a-zA-Z ]+$/.test(n))).toBe(true);
  });

  it("en 世界用英文货名", () => {
    const { vendors } = buildVendors(profiles, { seed: "s1", lang: "en" });
    const names = Object.values(vendors).flatMap((v) => v.goods.map((g) => g.name));
    expect(names.every((n) => !/[一-鿿]/.test(n))).toBe(true);
  });
});
