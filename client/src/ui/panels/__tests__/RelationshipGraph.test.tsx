import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { RelationshipGraph } from "../RelationshipGraph";
import type { RelationshipEdge, CharacterInfo } from "../../../types/api";

// WX-REL-REQ-006 / WX-REL-AC-006 — 关系图面板：环形布点 + 边着色 + 空态/失败态。
// loader 注入，不走网络。

function makeCharacters(): CharacterInfo[] {
  return [
    { id: "npc_1", name: "老周", role: "酒吧老板", nickname: "老周", location: "main_area", emotion: "calm" } as CharacterInfo,
    { id: "npc_2", name: "小蕾", role: "技师", nickname: "小蕾", location: "main_area", emotion: "calm" } as CharacterInfo,
    { id: "npc_3", name: "陈叔", role: "码头调度", nickname: "陈叔", location: "main_area", emotion: "calm" } as CharacterInfo,
    { id: "npc_4", name: "阿海", role: "码头工", nickname: "阿海", location: "main_area", emotion: "calm" } as CharacterInfo,
    { id: "npc_5", name: "苏姐", role: "摊主", nickname: "苏姐", location: "main_area", emotion: "calm" } as CharacterInfo,
  ];
}

function makeEdges(): RelationshipEdge[] {
  return [
    { from: "npc_1", to: "npc_2", affinity: 50, familiarity: 60, label: "朋友", labelIsFixed: false },
    { from: "npc_2", to: "npc_1", affinity: 50, familiarity: 60, label: "朋友", labelIsFixed: false },
    { from: "npc_3", to: "npc_4", affinity: 20, familiarity: 40, label: "superior", labelIsFixed: true },
    { from: "npc_4", to: "npc_3", affinity: 20, familiarity: 40, label: "subordinate", labelIsFixed: true },
    { from: "npc_5", to: "npc_1", affinity: -60, familiarity: 30, label: "仇人", labelIsFixed: false },
  ];
}

describe("RelationshipGraph", () => {
  it("给定 5 条边 → 渲染去重后的连线（同对 a->b/b->a 只画一条）+ 节点，颜色按 label 映射", async () => {
    const loadRelationships = vi.fn(() => Promise.resolve(makeEdges()));
    const loadCharacters = vi.fn(() => Promise.resolve(makeCharacters()));
    render(
      <RelationshipGraph onClose={() => {}} loadRelationships={loadRelationships} loadCharacters={loadCharacters} />,
    );

    await waitFor(() => expect(screen.getByTestId("relationship-graph-svg")).toBeInTheDocument());

    // 5 条边中 npc_1<->npc_2 与 npc_3<->npc_4 各去重成 1 条，npc_5->npc_1 独立 → 共 3 条连线。
    const edgeEls = screen.getAllByTestId("relationship-edge");
    expect(edgeEls).toHaveLength(3);

    const friendEdge = edgeEls.find((el) => el.getAttribute("data-label") === "朋友");
    expect(friendEdge?.querySelector("line")).toHaveAttribute("stroke", "#00b894");

    const superiorEdge = edgeEls.find((el) => el.getAttribute("data-label") === "superior");
    expect(superiorEdge?.querySelector("line")).toHaveAttribute("stroke", "#74b9ff");

    const enemyEdge = edgeEls.find((el) => el.getAttribute("data-label") === "仇人");
    expect(enemyEdge?.querySelector("line")).toHaveAttribute("stroke", "#e74c3c");

    // 节点数 = 参与边的唯一角色数（5）。
    expect(screen.getAllByTestId("relationship-node")).toHaveLength(5);
  });

  it("空数组 → 渲染占位文案，不抛、不白屏", async () => {
    render(
      <RelationshipGraph
        onClose={() => {}}
        loadRelationships={() => Promise.resolve([])}
        loadCharacters={() => Promise.resolve([])}
      />,
    );
    await waitFor(() => expect(screen.getByTestId("relationship-graph-empty")).toBeInTheDocument());
  });

  it("加载失败 → console.warn + 占位文案（不吞异常）", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    render(
      <RelationshipGraph
        onClose={() => {}}
        loadRelationships={() => Promise.reject(new Error("boom"))}
        loadCharacters={() => Promise.resolve([])}
      />,
    );
    await waitFor(() => expect(screen.getByTestId("relationship-graph-error")).toBeInTheDocument());
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });
});
