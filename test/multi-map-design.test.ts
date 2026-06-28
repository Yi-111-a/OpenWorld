import { describe, it, expect } from "vitest";
import {
  designMultiMapWorld,
  buildOfflineMultiMapDesign,
  normalizeMultiMapDesign,
  isMapGraphConnected,
} from "../orchestrator/src/multi-map-designer.mjs";

// WX-MAP-REQ-001 / WX-MAP-TEST-001 — 离线多图设计：≥2 图、连通、角色按图归属、确定性。
// 离线门控：测试默认无 ORCHESTRATOR_API_KEY（或 WX_OFFLINE=1）→ 走确定性「主街+衙门」。

describe("designMultiMapWorld（离线确定性）", () => {
  it("产出 maps.length≥2 且每张图都有 mapDescription", async () => {
    const design = await designMultiMapWorld("宋朝汴京：主街连着衙门");
    expect(design.maps.length).toBeGreaterThanOrEqual(2);
    expect(design.maps.map((m: { id: string }) => m.id)).toContain("main_street");
    expect(design.maps.map((m: { id: string }) => m.id)).toContain("yamen");
    for (const m of design.maps) {
      expect(typeof m.mapDescription).toBe("string");
      expect(m.mapDescription.length).toBeGreaterThan(0);
    }
  });

  it("mapGraph 连通：从起始图可达所有图，且成对双向", async () => {
    const design = await designMultiMapWorld("宋朝汴京：主街连着衙门");
    const ids = design.maps.map((m: { id: string }) => m.id);
    expect(isMapGraphConnected(ids, design.mapGraph)).toBe(true);
    // 主街↔衙门 双向各一条
    const dirs = design.mapGraph.map((e: { fromMapId: string; toMapId: string }) => `${e.fromMapId}->${e.toMapId}`);
    expect(dirs).toContain("main_street->yamen");
    expect(dirs).toContain("yamen->main_street");
  });

  it("每个角色归属唯一 mapId，且 mapId 都是合法图", async () => {
    const design = await designMultiMapWorld("宋朝汴京：主街连着衙门");
    const validIds = new Set(design.maps.map((m: { id: string }) => m.id));
    let total = 0;
    for (const m of design.maps) {
      for (const c of m.characters) {
        total += 1;
        expect(c.mapId).toBe(m.id); // 归属即所在图，唯一
        expect(validIds.has(c.mapId)).toBe(true);
      }
    }
    expect(total).toBeGreaterThan(0);
    expect(total).toBeLessThanOrEqual(8); // 全世界角色总数上限
  });

  it("同输入两次设计逐字段一致（确定性）", async () => {
    const a = await designMultiMapWorld("宋朝汴京：主街连着衙门");
    const b = await designMultiMapWorld("宋朝汴京：主街连着衙门");
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("锚点角色的 anchor 指向本图内的 region/element", async () => {
    const design = await designMultiMapWorld("宋朝汴京：主街连着衙门");
    for (const m of design.maps) {
      const localIds = new Set([
        ...m.regions.map((r: { id: string }) => r.id),
        ...m.interactiveElements.map((e: { id: string }) => e.id),
      ]);
      for (const c of m.characters) {
        if (c.anchor) expect(localIds.has(c.anchor.targetId)).toBe(true);
      }
    }
  });
});

describe("normalizeMultiMapDesign / 连通性负向", () => {
  it("规整保留 sceneType/timeConfig 等世界级字段", () => {
    const design = normalizeMultiMapDesign(buildOfflineMultiMapDesign("x"));
    expect(design.sceneType).toBe("open");
    expect(design.timeConfig.startTime).toBe("19:00");
    expect(design.worldActions.length).toBeGreaterThan(0);
  });

  it("断开的连接图 → 不连通", () => {
    expect(isMapGraphConnected(["a", "b"], [])).toBe(false);
  });
});
