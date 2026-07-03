import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { apiClient } from "../services/api-client";
import type { RelationshipEdge, CharacterInfo } from "../../types/api";

/**
 * WX-REL-REQ-006 — 关系图面板（环形布点）。数据来自只读端点 GET /api/relationships
 * （WX-REL-REQ-005）。门控关 / 无数据时渲染占位文案，不白屏、不抛。
 * loader 可注入（组件测试不走网络）；缺省走 apiClient。
 */
export interface RelationshipGraphProps {
  onClose: () => void;
  loadRelationships?: () => Promise<RelationshipEdge[]>;
  loadCharacters?: () => Promise<CharacterInfo[]>;
}

const LABEL_COLORS: Record<string, string> = {
  朋友: "#00b894",
  仇人: "#e74c3c",
  恋人: "#fd79a8",
  superior: "#74b9ff",
  subordinate: "#74b9ff",
};
const DEFAULT_EDGE_COLOR = "#7f8c8d"; // 熟人/陌生人/其余固定标签

function colorForLabel(label: string): string {
  return LABEL_COLORS[label] ?? DEFAULT_EDGE_COLOR;
}

interface GraphNode {
  id: string;
  name: string;
  x: number;
  y: number;
}

interface GraphEdge extends RelationshipEdge {
  key: string;
  from2: GraphNode;
  to2: GraphNode;
  color: string;
}

const SIZE = 360;
const CENTER = SIZE / 2;
const RADIUS = SIZE / 2 - 48;

function layoutNodes(ids: string[], nameOf: (id: string) => string): GraphNode[] {
  const n = ids.length;
  return ids.map((id, i) => {
    const angle = n > 0 ? (2 * Math.PI * i) / n - Math.PI / 2 : 0;
    return {
      id,
      name: nameOf(id),
      x: CENTER + RADIUS * Math.cos(angle),
      y: CENTER + RADIUS * Math.sin(angle),
    };
  });
}

export function RelationshipGraph({
  onClose,
  loadRelationships = () => apiClient.getRelationships(),
  loadCharacters = () => apiClient.getCharacters(),
}: RelationshipGraphProps) {
  const { t } = useTranslation();
  const [edges, setEdges] = useState<RelationshipEdge[] | null>(null);
  const [characters, setCharacters] = useState<CharacterInfo[]>([]);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(false);
    Promise.all([loadRelationships(), loadCharacters().catch(() => [])])
      .then(([edgeList, charList]) => {
        if (cancelled) return;
        setEdges(edgeList);
        setCharacters(charList);
        setLoading(false);
      })
      .catch((err) => {
        console.warn("[RelationshipGraph] Failed to load relationships:", err);
        if (!cancelled) {
          setError(true);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const nameOf = useMemo(() => {
    const map = new Map(characters.map((c) => [c.id, c.name]));
    return (id: string) => map.get(id) ?? id;
  }, [characters]);

  const { nodes, graphEdges } = useMemo(() => {
    if (!edges || edges.length === 0) return { nodes: [] as GraphNode[], graphEdges: [] as GraphEdge[] };
    const ids = Array.from(new Set(edges.flatMap((e) => [e.from, e.to]))).sort();
    const nodeList = layoutNodes(ids, nameOf);
    const nodeById = new Map(nodeList.map((n) => [n.id, n]));
    // 去重：a->b 与 b->a 只画一条线（用较大好感值代表颜色/标签，避免视觉重叠）。
    const seen = new Set<string>();
    const list: GraphEdge[] = [];
    for (const e of edges) {
      const pairKey = [e.from, e.to].sort().join("::");
      if (seen.has(pairKey)) continue;
      seen.add(pairKey);
      const from2 = nodeById.get(e.from);
      const to2 = nodeById.get(e.to);
      if (!from2 || !to2) continue;
      list.push({ ...e, key: `${e.from}->${e.to}`, from2, to2, color: colorForLabel(e.label) });
    }
    return { nodes: nodeList, graphEdges: list };
  }, [edges, nameOf]);

  return (
    <div style={backdropStyle} onClick={onClose}>
      <div style={panelStyle} onClick={(e) => e.stopPropagation()} data-testid="relationship-graph-panel">
        <div style={headerStyle}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 16 }}>🕸️</span>
            <span style={{ fontWeight: 700, fontSize: 14 }}>{t("relationships.title")}</span>
          </div>
          <button onClick={onClose} style={closeBtnStyle}>×</button>
        </div>

        <div style={bodyStyle}>
          {loading && <div style={placeholderStyle}>{t("relationships.loading")}</div>}
          {!loading && error && (
            <div data-testid="relationship-graph-error" style={{ ...placeholderStyle, color: "#ffb0b0" }}>
              {t("relationships.loadFailed")}
            </div>
          )}
          {!loading && !error && graphEdges.length === 0 && (
            <div data-testid="relationship-graph-empty" style={placeholderStyle}>
              {t("relationships.empty")}
            </div>
          )}
          {!loading && !error && graphEdges.length > 0 && (
            <svg
              viewBox={`0 0 ${SIZE} ${SIZE}`}
              width="100%"
              height={SIZE}
              data-testid="relationship-graph-svg"
              role="img"
            >
              {graphEdges.map((e) => (
                <g key={e.key} data-testid="relationship-edge" data-label={e.label} data-from={e.from} data-to={e.to}>
                  <line
                    x1={e.from2.x}
                    y1={e.from2.y}
                    x2={e.to2.x}
                    y2={e.to2.y}
                    stroke={e.color}
                    strokeWidth={2}
                    opacity={0.75}
                  />
                  <text
                    x={(e.from2.x + e.to2.x) / 2}
                    y={(e.from2.y + e.to2.y) / 2}
                    fill={e.color}
                    fontSize={9}
                    textAnchor="middle"
                  >
                    {e.affinity}/{e.familiarity}
                  </text>
                </g>
              ))}
              {nodes.map((n) => (
                <g key={n.id} data-testid="relationship-node" data-id={n.id}>
                  <circle cx={n.x} cy={n.y} r={16} fill="rgba(255,255,255,0.12)" stroke="rgba(255,255,255,0.35)" />
                  <text x={n.x} y={n.y + 3} fill="#fff" fontSize={10} textAnchor="middle">
                    {n.name.slice(0, 3)}
                  </text>
                </g>
              ))}
            </svg>
          )}
        </div>
      </div>
    </div>
  );
}

const backdropStyle: CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "rgba(0,0,0,0.5)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  zIndex: 200,
};

const panelStyle: CSSProperties = {
  width: 420,
  maxWidth: "92vw",
  maxHeight: "86vh",
  overflow: "auto",
  background: "rgba(16,18,32,0.98)",
  border: "1px solid rgba(255,255,255,0.15)",
  borderRadius: 10,
  color: "#e0e0e0",
  boxShadow: "0 20px 60px rgba(0,0,0,0.5)",
};

const headerStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  padding: "10px 14px",
  borderBottom: "1px solid rgba(255,255,255,0.1)",
};

const closeBtnStyle: CSSProperties = {
  background: "transparent",
  border: "none",
  color: "#ccc",
  fontSize: 18,
  cursor: "pointer",
  lineHeight: 1,
};

const bodyStyle: CSSProperties = {
  padding: 14,
};

const placeholderStyle: CSSProperties = {
  color: "#888",
  padding: 24,
  textAlign: "center",
  fontSize: 12,
};
