import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ForceGraph3D from "react-force-graph-3d";
import type { ForceGraphMethods, NodeObject, LinkObject } from "react-force-graph-3d";
import type { GraphData, GraphNode, GraphEdge } from "../lib/types";

const EDGE_TYPE_COLORS: Record<string, string> = {
  CALLS: "#1DA27E",
  IMPORTS: "#3b82f6",
  DEFINES: "#a855f7",
  DEFINES_METHOD: "#a855f7",
  CONTAINS_FILE: "#22c55e",
  CONTAINS_FOLDER: "#22c55e",
  CONTAINS_PACKAGE: "#22c55e",
  HANDLES: "#eab308",
  IMPLEMENTS: "#f97316",
  HTTP_CALLS: "#e11d48",
  ASYNC_CALLS: "#ec4899",
  GRPC_CALLS: "#f59e0b",
  GRAPHQL_CALLS: "#e879f9",
  TRPC_CALLS: "#a78bfa",
  CROSS_HTTP_CALLS: "#fb923c",
  CROSS_ASYNC_CALLS: "#fb7185",
  CROSS_GRPC_CALLS: "#fbbf24",
  CROSS_GRAPHQL_CALLS: "#f0abfc",
  CROSS_TRPC_CALLS: "#c4b5fd",
  CROSS_CHANNEL: "#fdba74",
  MEMBER_OF: "#64748b",
  TESTS_FILE: "#06b6d4",
};

const DEFAULT_EDGE_COLOR = "#444";
const DIM_NODE_COLOR = "#22303a";

/* Seeding scale: server layout coordinates span hundreds of units while
 * d3-force's default link distance is ~30, so shrink the initial positions to
 * roughly the simulation's natural scale. The layout stays live/draggable —
 * seeding only makes it settle faster and keeps clusters recognizable. */
const SEED_SCALE = 0.2;

interface FGNode {
  id: number;
  name: string;
  val: number;
  color: string;
  label: string;
  x?: number;
  y?: number;
  z?: number;
}

interface FGLink {
  source: number | FGNode;
  target: number | FGNode;
  type: string;
}

type FGMethods = ForceGraphMethods<NodeObject<FGNode>, LinkObject<FGNode, FGLink>>;

function linkEndpointId(end: number | FGNode): number {
  return typeof end === "object" ? end.id : end;
}

interface MissedSkeleton {
  nodes: GraphNode[];
  edges: GraphEdge[];
  ids: Set<number>;
}

/* Live-physics 3D view rendered with react-force-graph-3d: draggable nodes,
 * directional arrows, self-organizing layout seeded from the server layout. */
export function ForceScene3D({
  data,
  missed,
  highlightedIds,
  onNodeClick,
}: {
  data: GraphData;
  missed: MissedSkeleton | null;
  highlightedIds: Set<number> | null;
  onNodeClick: (node: GraphNode) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const fgRef = useRef<FGMethods | undefined>(undefined);
  const [dims, setDims] = useState({ w: 0, h: 0 });

  /* Track the container size — the lib defaults to window size otherwise */
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => setDims({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { graphData, byId } = useMemo(() => {
    const nodes: FGNode[] = data.nodes.map((n) => ({
      id: n.id,
      name: n.name,
      val: n.size,
      color: n.color,
      label: n.label,
      x: n.x * SEED_SCALE,
      y: n.y * SEED_SCALE,
      z: n.z * SEED_SCALE,
    }));

    /* Add missed skeleton nodes if present */
    if (missed) {
      for (const n of missed.nodes) {
        nodes.push({
          id: n.id,
          name: n.name,
          val: n.size,
          color: n.color,
          label: n.label,
          x: n.x * SEED_SCALE,
          y: n.y * SEED_SCALE,
          z: n.z * SEED_SCALE,
        });
      }
    }

    const ids = new Set(nodes.map((n) => n.id));
    const links: FGLink[] = data.edges
      .filter((e) => ids.has(e.source) && ids.has(e.target))
      .map((e) => ({ source: e.source, target: e.target, type: e.type }));

    /* Add missed skeleton edges */
    if (missed) {
      for (const e of missed.edges) {
        if (ids.has(e.source) && ids.has(e.target)) {
          links.push({ source: e.source, target: e.target, type: e.type });
        }
      }
    }

    const byId = new Map(data.nodes.map((n) => [n.id, n]));
    if (missed) {
      for (const n of missed.nodes) {
        byId.set(n.id, n);
      }
    }

    return { graphData: { nodes, links }, byId };
  }, [data, missed]);

  const hasHighlight = Boolean(highlightedIds && highlightedIds.size > 0);

  const nodeColor = useCallback(
    (n: NodeObject<FGNode>) =>
      hasHighlight && !highlightedIds!.has(n.id) ? DIM_NODE_COLOR : n.color,
    [hasHighlight, highlightedIds],
  );

  const linkColor = useCallback(
    (l: LinkObject<FGNode, FGLink>) => {
      const base = EDGE_TYPE_COLORS[l.type] ?? DEFAULT_EDGE_COLOR;
      if (!hasHighlight) return base;
      const s = linkEndpointId(l.source as number | FGNode);
      const t = linkEndpointId(l.target as number | FGNode);
      return highlightedIds!.has(s) && highlightedIds!.has(t) ? base : "#101820";
    },
    [hasHighlight, highlightedIds],
  );

  const handleClick = useCallback(
    (n: NodeObject<FGNode>) => {
      const orig = byId.get(n.id);
      if (orig) onNodeClick(orig);
    },
    [byId, onNodeClick],
  );

  /* Fly the camera to the selection centroid using live simulation coords */
  useEffect(() => {
    const fg = fgRef.current;
    if (!fg || !highlightedIds || highlightedIds.size === 0) return;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    let count = 0;
    for (const n of graphData.nodes) {
      if (highlightedIds.has(n.id) && n.x !== undefined) {
        cx += n.x;
        cy += n.y ?? 0;
        cz += n.z ?? 0;
        count++;
      }
    }
    if (count === 0) return;
    cx /= count;
    cy /= count;
    cz /= count;
    const dist = highlightedIds.size <= 2 ? 60 : 160;
    fg.cameraPosition({ x: cx, y: cy, z: cz + dist }, { x: cx, y: cy, z: cz }, 800);
  }, [highlightedIds, graphData]);

  return (
    <div ref={containerRef} className="w-full h-full">
      {dims.w > 0 && dims.h > 0 && (
        <ForceGraph3D<FGNode, FGLink>
          ref={fgRef}
          width={dims.w}
          height={dims.h}
          graphData={graphData}
          backgroundColor="#06090f"
          nodeColor={nodeColor}
          nodeVal={(n) => n.val}
          nodeLabel={(n) => `${n.name} · ${n.label}`}
          nodeOpacity={0.85}
          nodeResolution={12}
          linkColor={linkColor}
          linkOpacity={0.3}
          linkDirectionalArrowLength={3}
          linkDirectionalArrowRelPos={1}
          onNodeClick={handleClick}
          warmupTicks={40}
          cooldownTime={8000}
        />
      )}
    </div>
  );
}
