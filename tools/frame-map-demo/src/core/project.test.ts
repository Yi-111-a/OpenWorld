import { describe, it, expect } from "vitest";
import {
  createProject, expandInDirection, expandRing, completeTile, setTileFeather,
  serializeProject, deserializeProject, CENTER_ID,
} from "./project";
import { tileKey } from "./geometry";

describe("project：扩展 + 去重（测试 5）", () => {
  it("同一位置不重复创建 tile（同方向连点两次只加一次）", () => {
    let p = createProject("center.png");
    const r1 = expandInDirection(p, CENTER_ID, "right");
    p = r1.project;
    expect(r1.added).not.toBeNull();
    const r2 = expandInDirection(p, CENTER_ID, "right"); // 再次向右 → 位置已存在
    expect(r2.added).toBeNull();
    expect(r2.project.tiles.filter((t) => t.id === tileKey(0.85, 0))).toHaveLength(1);
  });

  it("只能从 complete tile 扩展；empty tile 扩展被拒", () => {
    let p = createProject("center.png");
    p = expandInDirection(p, CENTER_ID, "right").project;
    const rightId = tileKey(0.85, 0);
    // 右 tile 还是 empty → 不能扩展
    expect(expandInDirection(p, rightId, "right").added).toBeNull();
    // 上传图 → complete → 可扩展
    p = completeTile(p, rightId, "right.png");
    expect(expandInDirection(p, rightId, "right").added).not.toBeNull();
  });

  it("整圈扩展中心=4 块；从外围 tile 继续 → 第二圈（去重不回填中心）", () => {
    let p = createProject("center.png");
    const ring1 = expandRing(p, CENTER_ID, 4);
    p = ring1.project;
    expect(ring1.added).toHaveLength(4);
    const rightId = tileKey(0.85, 0);
    p = completeTile(p, rightId, "right.png");
    const ring2 = expandRing(p, rightId, 4);
    // 第二圈：不包含中心(0,0)（被向外过滤/去重），包含 1.7,0
    expect(ring2.added.some((t) => t.id === "0,0")).toBe(false);
    expect(ring2.added.some((t) => t.id === tileKey(1.7, 0))).toBe(true);
  });

  it("可持续向外多圈扩展（>3×3）：中心整圈→右→右上角→再向外，tile 数持续增长", () => {
    let p = createProject("center.png");
    p = expandRing(p, CENTER_ID, 4).project;
    for (const t of p.tiles) if (t.status === "empty") p = completeTile(p, t.id, `${t.id}.png`);
    const before = p.tiles.length;
    // 从每个已完成的一圈 tile 继续整圈扩展
    for (const t of [...p.tiles]) if (t.id !== CENTER_ID) p = expandRing(p, t.id, 4).project;
    expect(p.tiles.length).toBeGreaterThan(before);
    // 应超过固定 3×3=9
    expect(p.tiles.length).toBeGreaterThan(9);
  });
});

describe("project：序列化往返（测试 12）", () => {
  it("导出 JSON 再导入，坐标与羽化一致", () => {
    let p = createProject("center.png");
    p = expandInDirection(p, CENTER_ID, "right").project;
    p = completeTile(p, tileKey(0.85, 0), "right.png");
    p = setTileFeather(p, tileKey(0.85, 0), { top: 0, right: 10, bottom: 0, left: 20 });

    const json = serializeProject(p, (t) => (t.imageUrl ? `images/${t.id}.png` : undefined));
    // 反序列化：把 imagePath 解析回一个 url（模拟从 ZIP 恢复）
    const restored = deserializeProject(json, (t) => (t.imagePath ? `resolved:${t.imagePath}` : undefined));

    // 坐标一致
    for (const orig of p.tiles) {
      const got = restored.tiles.find((t) => t.id === orig.id)!;
      expect(got.x).toBe(orig.x);
      expect(got.y).toBe(orig.y);
      expect(got.width).toBe(orig.width);
      expect(got.height).toBe(orig.height);
      expect(got.feather).toEqual(orig.feather);
    }
    // overlap 一致
    expect(restored.overlap).toEqual(p.overlap);
    // 有 imagePath 的 tile 恢复为 complete
    expect(restored.tiles.find((t) => t.id === tileKey(0.85, 0))!.status).toBe("complete");
  });

  it("JSON 序列化结果结构符合 spec（version/overlap/tiles[]）", () => {
    const p = createProject("center.png");
    const json = serializeProject(p);
    expect(json.version).toBe(1);
    expect(json.overlap).toEqual({ horizontal: 0.15, vertical: 0.15 });
    expect(json.tiles[0]).toMatchObject({ id: "0,0", x: 0, y: 0, width: 1, height: 1, status: "complete" });
    expect(json.tiles[0].feather).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });
});
